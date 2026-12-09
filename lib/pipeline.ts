import "server-only";
import { createFollowupDrafts } from "./actions/followups";
import { buildSlackMessage, demoSlackEnabled, sendSlackAlert } from "./actions/slack";
import { loadConfig, type IcpConfig } from "./config";
import { db } from "./db";
import { isPersonalEmail } from "./email";
import { enrichLead } from "./enrich";
import { claimEnrichmentCredit, readCache } from "./enrich/cache";
import { sendToClay } from "./enrich/clay";
import type { EnrichOutcome } from "./enrich/types";
import type { Lead } from "./lead";
import { readMessage, type MessageReading } from "./message";
import { aiCostUsd, aiReason, fallbackReason, personalEmailReason, templateReason, type Reason } from "./reason";
import { buildSalesView, type SalesView } from "./sales-view";
import { isPersonalSample, isSampleLead, sampleEnrichment } from "./samples";
import { decidePath, scoreLead, type Path, type ScoreResult } from "./score";
import { buildAction, type ResultAction } from "./result";
import { newReadToken, signedCallbackUrl } from "./sign";

export type Mode = "apollo" | "clay";

export type LeadContext = {
  origin: string; // this Doorman deployment, e.g. https://doorman.vercel.app
  mode?: Mode; // defaults to icp.yaml `enrichment`; the eval overrides it
  isEval?: boolean; // eval leads skip Slack and follow-up drafts
};

// salesView: sample leads only (the demo page's "What sales sees" panel).
export type Decided = { leadId: string; status: "decided"; action: ResultAction; salesView?: SalesView; runActions: () => Promise<void> };
export type Pending = { leadId: string; status: "pending"; readToken: string };

// How long a signed Clay callback URL stays valid. Longer than the 15s
// fallback on purpose: late Clay data is still cached for next time.
const CALLBACK_TTL_MS = 10 * 60 * 1000;

const freeReason = (text: string): Reason => ({ text, source: "template", inputTokens: 0, outputTokens: 0, ms: 0 });

// Submit -> decision. Apollo mode decides within this request. Clay mode
// returns "pending" and the lead is decided by Clay's callback, or by the
// 15s timeout when the browser polls (see finishLead callers).
export async function processLead(lead: Lead, ctx: LeadContext): Promise<Decided | Pending> {
  const createdAtMs = Date.now();
  // Each form can have its own ICP config (forms.yaml); unknown forms use the default.
  const config = loadConfig(lead.form_id);
  const mode = ctx.mode ?? config.enrichment;
  const personal = isPersonalEmail(lead.email, config.personal_email_domains) || isPersonalSample(lead.email);
  // Demo-page sample leads carry their own enrichment: no Apollo, no Clay, no Slack, no drafts.
  const sample = sampleEnrichment(lead.email);
  const base = { lead, config, mode, personal, createdAtMs, origin: ctx.origin, isEval: Boolean(ctx.isEval), isSample: isSampleLead(lead.email) };

  if (mode === "clay" && !personal && !sample) return startClay(base);

  // Haiku reads the message while Apollo looks the lead up, so it adds no wait.
  // Personal emails go straight to bad and skip it.
  const message = personal ? undefined : readMessage(lead.need, config.message);

  // Save the lead and enrich it at the same time; neither needs the other.
  const [saved, enrichment] = await Promise.all([
    db().from("leads").insert({ ...lead, mode, is_eval: base.isEval }).select("id").single(),
    personal
      ? Promise.resolve(null)
      : sample
        ? Promise.resolve({ ok: true as const, source: "cache" as const, data: sample, credits: 0, ms: 0 })
        : enrichLead(lead, config),
  ]);
  if (saved.error) throw new Error(`could not save lead: ${saved.error.message}`);

  const credits = enrichment?.credits ?? 0;
  const finished = await finishLead({
    ...base,
    leadId: saved.data.id,
    enrichment,
    enrichCostUsd: credits * config.pricing.apollo_credit_usd,
    onlyIfPending: false,
    message,
  });
  return { leadId: saved.data.id, status: "decided", ...finished! };
}

type Base = {
  lead: Lead;
  config: IcpConfig;
  mode: Mode;
  personal: boolean;
  createdAtMs: number;
  origin: string;
  isEval: boolean;
  isSample?: boolean;
};

async function startClay(base: Base): Promise<Decided | Pending> {
  const { lead, config } = base;
  const started = Date.now();

  // A lead we already know (from Apollo or an earlier Clay run) costs nothing.
  const cached = await readCache(lead.email, config.limits.cache_days);
  const claim = cached === undefined ? await claimEnrichmentCredit("clay", config.limits.max_enrichments_per_day) : null;
  const sending = cached === undefined && claim === "ok";
  const readToken = newReadToken();
  const credits = sending ? config.pricing.clay_credits_per_lead : 0;

  const saved = await db()
    .from("leads")
    .insert({
      ...lead,
      mode: "clay",
      is_eval: base.isEval,
      status: sending ? "pending" : "received",
      read_token: sending ? readToken : null,
      credits_used: credits,
    })
    .select("id")
    .single();
  if (saved.error) throw new Error(`could not save lead: ${saved.error.message}`);
  const leadId: string = saved.data.id;

  const finishNow = async (enrichment: EnrichOutcome, onlyIfPending: boolean): Promise<Decided> => {
    const finished = await finishLead({ ...base, leadId, enrichment, enrichCostUsd: 0, onlyIfPending });
    return { leadId, status: "decided", ...finished! };
  };

  if (cached !== undefined) {
    return finishNow(
      cached
        ? { ok: true, source: "cache", data: cached, credits: 0, ms: Date.now() - started }
        : { ok: false, fallbackReason: "clay_no_match", credits: 0, ms: Date.now() - started },
      false,
    );
  }
  if (claim !== "ok") {
    const reason = claim === "limit" ? "spend_limit" : "spend_guard_unavailable";
    return finishNow({ ok: false, fallbackReason: reason, credits: 0, ms: Date.now() - started }, false);
  }

  // DOORMAN_PUBLIC_URL overrides (tunnels, custom domains); otherwise Clay
  // calls back the same deployment the visitor submitted to.
  const callbackBase = process.env.DOORMAN_PUBLIC_URL?.trim() || base.origin;
  const sent = await sendToClay({ lead_id: leadId, callback_url: signedCallbackUrl(callbackBase, leadId, CALLBACK_TTL_MS), lead });
  if (!sent.ok) {
    console.error("[doorman] Clay mode fell back to okay fit:", sent.error);
    // Clay never got the row, so it spent nothing.
    await db().from("leads").update({ credits_used: 0 }).eq("id", leadId);
    return finishNow({ ok: false, fallbackReason: "clay_error", credits: 0, ms: Date.now() - started }, true);
  }
  return { leadId, status: "pending", readToken };
}

export type FinishInput = Base & {
  leadId: string;
  enrichment: EnrichOutcome | null; // null = personal email, never enriched
  enrichCostUsd: number;
  // Clay mode: only finish if nobody else (callback vs. timeout) finished first.
  onlyIfPending: boolean;
  // A message reading already under way; read here if not (Clay callbacks).
  message?: Promise<MessageReading>;
};

// Score, explain, route, record. Shared by Apollo mode, Clay's callback, and
// the Clay timeout, so a lead is judged the same way however its data arrived.
// Returns null if another request already decided this lead.
export async function finishLead(input: FinishInput): Promise<Omit<Decided, "leadId" | "status"> | null> {
  const { leadId, lead, config, personal, enrichment } = input;

  let path: Path;
  let scored: ScoreResult | null = null;
  let cappedBy: string | null = null;
  let reason: Reason;

  // Adds information only: the use case and buying signal never change the path.
  const reading = enrichment === null ? null : await (input.message ?? readMessage(lead.need, config.message));
  const scoreStarted = Date.now();

  if (enrichment === null) {
    path = "bad"; // personal inbox: no credits or tokens spent
    reason = freeReason(personalEmailReason());
  } else if (!enrichment.ok) {
    path = "okay"; // enrichment failed: never lose the lead
    reason = freeReason(fallbackReason(enrichment.fallbackReason));
  } else {
    scored = scoreLead(lead, enrichment.data, config.scoring, config.message);
    ({ path, cappedBy } = decidePath(scored, enrichment.data, config));
    // Claude only for leads worth a sales rep's attention; bad fits get the free template.
    reason =
      path === "bad"
        ? freeReason(templateReason(lead, enrichment.data, scored))
        : await aiReason(lead, enrichment.data, scored, path, config.reason);
  }
  const scoreMs = Date.now() - scoreStarted - reason.ms;
  const costUsd =
    input.enrichCostUsd + aiCostUsd(reason, config.pricing) + (reading ? aiCostUsd({ ...reading, text: "", source: "ai" }, config.pricing) : 0);

  let update = db()
    .from("leads")
    .update({
      status: "decided",
      decided_at: new Date().toISOString(),
      path,
      score: scored?.score ?? null,
      score_breakdown: scored?.breakdown ?? null,
      path_capped_by: cappedBy,
      message_bonus: scored?.bonus.points ?? 0,
      use_case: reading?.useCase ?? null,
      buying_signal: reading?.buyingSignal ?? null,
      reason: reason.text,
      reason_source: reason.source,
      ai_input_tokens: reason.inputTokens,
      ai_output_tokens: reason.outputTokens,
      enrichment_source: enrichment === null ? "skipped" : enrichment.ok ? enrichment.source : null,
      fallback_reason: enrichment && !enrichment.ok ? enrichment.fallbackReason : null,
      ...(input.mode === "apollo" ? { credits_used: enrichment?.credits ?? 0 } : {}),
      cost_usd: costUsd,
      timings: {
        enrich_ms: enrichment?.ms ?? 0,
        score_ms: scoreMs,
        reason_ms: reason.ms,
        message_ms: reading?.ms ?? 0,
        total_ms: Date.now() - input.createdAtMs,
      },
    })
    .eq("id", leadId);
  if (input.onlyIfPending) update = update.eq("status", "pending");
  const { data, error } = await update.select("id");

  if (error) {
    // The lead row already exists, so a failed update loses detail, not the lead.
    console.error("[doorman] could not record outcome for lead", leadId, error.message);
  } else if (input.onlyIfPending && data.length === 0) {
    return null; // the callback and the timeout raced, and the other one won
  }

  const action = buildAction(
    path,
    { personalEmail: personal, origin: input.origin, envCalLink: process.env.NEXT_PUBLIC_CAL_LINK },
    config.actions,
  );

  const enriched = enrichment?.ok ? enrichment.data : null;
  const runActions = async () => {
    let actions: Record<string, unknown> = {};
    let extraCost = 0;
    if (input.isEval) {
      actions = { skipped: "eval" }; // the eval measures decisions; it must not ping sales or draft emails
    } else if (input.isSample && !(path === "great" && demoSlackEnabled())) {
      // Demo-page sample leads: anyone can click them, so they don't ping sales (except great ones with DOORMAN_DEMO_SLACK, locally).
      actions = { skipped: "sample" };
    } else if (path === "great" && enriched && scored) {
      actions = { slack: await sendSlackAlert(buildSlackMessage(lead, enriched, scored.score, reason.text, reading)) };
    } else if (path === "okay") {
      // Demo only: in production, okay leads hand off to Roboflow's existing email follow-up instead of these drafts.
      const followups = await createFollowupDrafts(leadId, lead, enriched, config);
      extraCost = aiCostUsd({ ...followups, text: "", source: "ai", ms: 0 }, config.pricing);
      actions = { followups: { status: followups.status, count: followups.count, writer: followups.writer } };
    }
    if (Object.keys(actions).length === 0) return;
    const { error } = await db()
      .from("leads")
      .update({ actions, ...(extraCost ? { cost_usd: costUsd + extraCost } : {}) })
      .eq("id", leadId);
    if (error) console.error("[doorman] could not record actions for lead", leadId, error.message);
  };

  // Demo only: sample leads also get what sales would see. Never real submissions.
  const salesView = input.isSample ? buildSalesView({ lead, path, scored, reason: reason.text, reading, enriched }) : undefined;

  return { action, ...(salesView ? { salesView } : {}), runActions };
}
