/**
 * Doorman eval: run hand-labeled leads through a live Doorman and measure it.
 *
 *   npx vercel@latest env run -- npx tsx scripts/eval.ts --base https://<preview>.vercel.app
 *
 * (`vercel env run` supplies a fresh VERCEL_OIDC_TOKEN so the script gets past
 * preview protection. Against a local server, plain `npx tsx scripts/eval.ts` works.)
 *
 * Options:
 *   --base <url>     Doorman to test (required)
 *   --file <path>    labeled leads CSV (default data/leads/test-leads.csv)
 *   --mode apollo    enrichment mode to request (only apollo is measured today)
 *   --set holdout    leads the rules were never tuned on; reported in their own section
 *
 * Reads:   the CSV (name,email,company,role,team_size,need,label), .env.local
 *          (DOORMAN_EVAL_SECRET, Supabase keys to read back timings and cost)
 * Writes:  data/eval-runs/<time>.json + .md   per-lead detail (gitignored: real people)
 *          docs/results.md                     aggregates only, safe to commit
 *
 * Eval leads are marked is_eval: they skip Slack and follow-up drafts. Reruns
 * reuse cached enrichment, so they cost no Apollo credits.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { parseConfig } from "../lib/config";
import { parseCsv } from "../lib/csv";

export { parseCsv };

type Path = "great" | "okay" | "bad";
const PATHS: Path[] = ["great", "okay", "bad"];

type LabeledLead = { row: number; name: string; email: string; company: string; role?: string; team_size?: string; need?: string; label: Path };

type LeadResult = {
  row: number;
  domain: string;
  label: Path;
  predicted: Path | null;
  correct: boolean;
  clientMs: number;
  error?: string;
  leadId?: string;
  // read back from Supabase
  score?: number | null;
  serverMs?: number;
  enrichMs?: number;
  reasonMs?: number;
  enrichmentSource?: string | null;
  fallbackReason?: string | null;
  cappedBy?: string | null;
  credits?: number;
  costUsd?: number;
  reasonSource?: string | null;
  reason?: string | null;
};

type Run = {
  startedAt: string;
  base: string;
  mode: string;
  file: string;
  // "tuning": leads icp.yaml may be tuned on. "holdout": leads it must never be tuned on.
  set?: "tuning" | "holdout";
  icpYamlSha: string;
  // pricing.apollo_credit_usd when the run was recorded (older runs: the then-current 0.025).
  apolloCreditUsd?: number;
  results: LeadResult[];
};

// ---------- small helpers ----------

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function die(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

export function readLeads(file: string): LabeledLead[] {
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  const cols = header.map((h) => h.trim().toLowerCase());
  for (const required of ["name", "email", "company", "label"]) {
    if (!cols.includes(required)) die(`${file} is missing the "${required}" column. Expected: name,email,company,role,team_size,need,label`);
  }
  return rows.map((cells, i) => {
    const get = (c: string) => cells[cols.indexOf(c)]?.trim() || undefined;
    const label = get("label")?.toLowerCase();
    if (!PATHS.includes(label as Path)) die(`row ${i + 2}: label must be great, okay, or bad (got "${get("label") ?? ""}")`);
    return {
      row: i + 2, name: get("name")!, email: get("email")!, company: get("company")!,
      role: get("role"), team_size: get("team_size"), need: get("need"), label: label as Path,
    };
  });
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Fingerprint of only the icp.yaml parts that decide a lead's path. Changing
// limits, pricing, copy, or follow-up templates is not "tuning".
export function decisionRulesSha(icpYaml: string): string {
  const c = parseConfig(icpYaml);
  const rules = {
    thresholds: c.thresholds,
    scoring: c.scoring,
    path_caps: c.path_caps,
    personal_email_domains: c.personal_email_domains,
    // The keyword bonus can move a lead's path; the Haiku reader can't.
    message_bonus: c.message && { points: c.message.bonus_points, keywords: c.message.bonus_keywords },
  };
  return createHash("sha256").update(JSON.stringify(rules)).digest("hex").slice(0, 12);
}

// ---------- running leads ----------

function requestHeaders(base: string, mode: string): Record<string, string> {
  const secret = process.env.DOORMAN_EVAL_SECRET;
  if (!secret) die("DOORMAN_EVAL_SECRET is empty in .env.local");
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-doorman-eval": secret, "x-doorman-mode": mode };
  if (new URL(base).hostname.endsWith(".vercel.app")) {
    // Preview protection: the local dev token from `vercel env run`, or the project's bypass secret.
    if (process.env.VERCEL_OIDC_TOKEN) headers["x-vercel-trusted-oidc-idp-token"] = process.env.VERCEL_OIDC_TOKEN;
    if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  }
  return headers;
}

async function readJson(res: Response, what: string): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    if (/vercel/i.test(text) && /(log ?in|authenticat|sso)/i.test(text)) {
      die(`${what} hit Vercel's login wall. Run the eval through \`npx vercel@latest env run -- npx tsx scripts/eval.ts ...\` so it gets a fresh token.`);
    }
    throw new Error(`${what}: HTTP ${res.status}, not JSON`);
  }
}

// Submit -> decision, timed from the client's side like a real visitor.
async function runLead(lead: LabeledLead, base: string, headers: Record<string, string>): Promise<LeadResult> {
  const { row, label, name, email, company, role, team_size, need } = lead;
  const domain = email.split("@")[1] ?? "";
  const started = performance.now();
  try {
    const res = await fetch(`${base}/api/submit`, { method: "POST", headers, body: JSON.stringify({ name, email, company, role, team_size, need, form_id: "eval" }), redirect: "manual" });
    let body = await readJson(res, "submit");
    if (!res.ok) throw new Error(`submit: HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
    const leadId = body.leadId as string;
    // Clay mode: poll like the embed does.
    for (let i = 0; body.status === "pending" && i < 40; i++) {
      await new Promise((r) => setTimeout(r, Number(body.retryAfterMs ?? 1000)));
      body = await readJson(await fetch(`${base}/api/lead/${leadId}?token=${body.readToken ?? ""}`, { headers }), "status check");
    }
    const predicted = ((body.action as { path?: Path } | undefined)?.path ?? null) as Path | null;
    return { row, domain, label, predicted, correct: predicted === label, clientMs: Math.round(performance.now() - started), leadId };
  } catch (err) {
    return { row, domain, label, predicted: null, correct: false, clientMs: Math.round(performance.now() - started), error: (err as Error).message };
  }
}

// Server-side detail (timings, cost, why) for each lead, from Supabase.
async function readBack(results: LeadResult[]): Promise<void> {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const ids = results.map((r) => r.leadId).filter((id): id is string => Boolean(id));
  const { data, error } = await db
    .from("leads")
    .select("id, score, timings, enrichment_source, fallback_reason, path_capped_by, credits_used, cost_usd, reason_source, reason")
    .in("id", ids);
  if (error) die(`could not read results back from Supabase: ${error.message}`);
  const byId = new Map((data ?? []).map((d) => [d.id, d]));
  for (const r of results) {
    const d = r.leadId ? byId.get(r.leadId) : undefined;
    if (!d) continue;
    Object.assign(r, {
      score: d.score,
      serverMs: d.timings?.total_ms,
      enrichMs: d.timings?.enrich_ms,
      reasonMs: d.timings?.reason_ms,
      enrichmentSource: d.enrichment_source,
      fallbackReason: d.fallback_reason,
      cappedBy: d.path_capped_by,
      credits: Number(d.credits_used ?? 0),
      costUsd: Number(d.cost_usd ?? 0),
      reasonSource: d.reason_source,
      reason: d.reason,
    });
  }
}

// ---------- metrics ----------

export type Metrics = ReturnType<typeof computeMetrics>;

// Dollar cost depends on each team's Apollo plan, so it's reported as credits
// plus the Claude dollars; apolloCreditUsd (the price the run was costed at)
// separates the two.
export function computeMetrics(results: LeadResult[], apolloCreditUsd = 0.025) {
  const n = results.length;
  const ok = results.filter((r) => !r.error);
  const correct = results.filter((r) => r.correct).length;
  const confusion = Object.fromEntries(
    PATHS.map((label) => [label, Object.fromEntries([...PATHS, "error"].map((p) => [p, results.filter((r) => r.label === label && (r.predicted ?? "error") === p).length]))]),
  ) as Record<Path, Record<Path | "error", number>>;
  const recall = Object.fromEntries(PATHS.map((p) => {
    const total = results.filter((r) => r.label === p).length;
    return [p, { correct: confusion[p][p], total }];
  })) as Record<Path, { correct: number; total: number }>;
  const client = ok.map((r) => r.clientMs);
  const enriched = ok.filter((r) => r.enrichmentSource !== "skipped");
  const sources = ok.reduce<Record<string, number>>((acc, r) => {
    const key = r.enrichmentSource ?? (r.fallbackReason ? `fallback:${r.fallbackReason}` : "unknown");
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  const totalCost = ok.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  const totalCredits = ok.reduce((s, r) => s + (r.credits ?? 0), 0);
  const apolloCalls = ok.filter((r) => r.enrichmentSource === "apollo").length;
  const cacheHits = ok.filter((r) => r.enrichmentSource === "cache").length;
  return {
    n,
    errors: results.filter((r) => r.error).length,
    accuracy: n ? correct / n : NaN,
    correct,
    confusion,
    recall,
    p50ClientMs: percentile(client, 50),
    p95ClientMs: percentile(client, 95),
    maxClientMs: client.length ? Math.max(...client) : NaN,
    under10s: client.filter((ms) => ms < 10_000).length,
    p50ServerMs: percentile(ok.map((r) => r.serverMs ?? NaN).filter(Number.isFinite), 50),
    costPerLeadUsd: ok.length ? totalCost / ok.length : NaN,
    claudeCostPerLeadUsd: ok.length ? Math.max(0, totalCost - totalCreditsOf(ok) * apolloCreditUsd) / ok.length : NaN,
    totalCostUsd: totalCost,
    creditsPerLead: ok.length ? totalCredits / ok.length : NaN,
    totalCredits,
    fallbacks: ok.filter((r) => r.fallbackReason).length,
    capped: ok.filter((r) => r.cappedBy).length,
    sources,
    // "cold" = enrichment actually came from the provider; cached reruns are far faster and free.
    runType: enriched.length === 0 ? "no enrichment" : cacheHits === 0 ? "cold" : apolloCalls === 0 ? "cached rerun" : "mixed",
  };
}

function totalCreditsOf(results: LeadResult[]): number {
  return results.reduce((s, r) => s + (r.credits ?? 0), 0);
}

// Why did a lead land on the wrong path? Categories only, never who.
function mismatchCause(r: LeadResult): string {
  if (r.error) return "request error";
  if (r.enrichmentSource === "skipped") return "personal email";
  if (r.fallbackReason) return `fallback (${r.fallbackReason})`;
  if (r.cappedBy) return `path cap: ${r.cappedBy}`;
  return `score ${r.score ?? "?"}`;
}

// ---------- reports ----------

const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "–");
const secs = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : "–");
// Haiku costs fractions of a cent: show enough digits that it doesn't round to $0.
const usd = (x: number) => (!Number.isFinite(x) ? "–" : x === 0 ? "$0" : x < 0.01 ? `$${x.toPrecision(2)}` : `$${x.toFixed(4)}`);

function metricRows(m: Metrics): Array<[string, string]> {
  return [
    ["Accuracy vs. hand labels", `${pct(m.accuracy)} (${m.correct}/${m.n})`],
    ["Great leads routed great", `${m.recall.great.correct}/${m.recall.great.total}`],
    ["Okay leads routed okay", `${m.recall.okay.correct}/${m.recall.okay.total}`],
    ["Bad leads routed bad", `${m.recall.bad.correct}/${m.recall.bad.total}`],
    ["p50 submit → decision", secs(m.p50ClientMs)],
    ["p95 submit → decision", secs(m.p95ClientMs)],
    ["Slowest lead", secs(m.maxClientMs)],
    ["Decided in under 10s", `${m.under10s}/${m.n - m.errors}`],
    ["Apollo credits per lead", Number.isFinite(m.creditsPerLead) ? m.creditsPerLead.toFixed(2) : "–"],
    ["Claude cost per lead", usd(m.claudeCostPerLeadUsd)],
    ["Fell back to okay (no data / timeout)", `${m.fallbacks}`],
    ["Run type", m.runType],
  ];
}

function confusionTable(m: Metrics): string {
  const hasErrors = PATHS.some((p) => m.confusion[p].error > 0);
  const cols = hasErrors ? [...PATHS, "error"] : PATHS;
  const head = `| Your label ↓ / Doorman → | ${cols.join(" | ")} |\n|---|${cols.map(() => "---").join("|")}|`;
  const body = PATHS.map((l) => `| **${l}** | ${cols.map((p) => (l === p ? `**${m.confusion[l][p as Path]}**` : m.confusion[l][p as Path])).join(" | ")} |`);
  return [head, ...body].join("\n");
}

function mismatchSummary(results: LeadResult[]): string {
  const groups = new Map<string, number>();
  for (const r of results.filter((x) => !x.correct)) {
    const key = `${r.label} → ${r.predicted ?? "error"}: ${mismatchCause(r)}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  if (groups.size === 0) return "No mismatches.";
  return [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k} (${v})`).join("\n");
}

// The holdout section: leads icp.yaml was never tuned on. Only the FIRST holdout
// run counts: rerunning a holdout after seeing its result turns it into tuning data.
function renderHoldout(holdout: Run[], tunedSha: string, baseline: Metrics, tuned: Metrics): string {
  const first = holdout[0];
  const m = computeMetrics(first.results, first.apolloCreditUsd);
  const sameRules = first.icpYamlSha === tunedSha;
  return `
## Holdout: ${m.n} leads the rules were never tuned on

I labeled these leads from the ICP definition alone and ran them once, after tuning, with the rules frozen. I tuned
nothing on them, so quote this accuracy; the tuned column above is optimistic.

- **Run:** ${first.startedAt}, ${m.runType}${sameRules ? ", same rules as the tuned column" : " ⚠ rules differ from the tuned column, so this is not a clean holdout"}
${holdout.length > 1 ? `- ⚠ The holdout was run ${holdout.length} times; only the first run is shown.\n` : ""}
| | Baseline (tuning set, before tuning) | Tuned (tuning set, optimistic) | **Holdout (new leads)** |
|---|---|---|---|
| Accuracy | ${pct(baseline.accuracy)} (${baseline.correct}/${baseline.n}) | ${pct(tuned.accuracy)} (${tuned.correct}/${tuned.n}) | **${pct(m.accuracy)} (${m.correct}/${m.n})** |

${metricRows(m).map(([k, v], i) => (i === 0 ? "| Holdout metric | Value |\n|---|---|\n" : "") + `| ${k} | ${v} |`).join("\n")}

${confusionTable(m)}

${mismatchSummary(first.results)}
`;
}

export function renderResults(runs: Run[], holdout: Run[] = []): string {
  const first = runs[0];
  const latest = runs[runs.length - 1];
  const mFirst = computeMetrics(first.results, first.apolloCreditUsd);
  const mLatest = computeMetrics(latest.results, latest.apolloCreditUsd);
  const tuned = runs.length > 1 && first.icpYamlSha !== latest.icpYamlSha;
  const clay = "not measured: needs a Clay plan with Webhook + HTTP API";

  const header = tuned
    ? "| Metric | Apollo mode (first run, before tuning) | Apollo mode (latest, after tuning) | Clay mode |\n|---|---|---|---|"
    : "| Metric | Apollo mode | Clay mode |\n|---|---|---|";
  const rowsFirst = metricRows(mFirst);
  // A cached rerun is faster and nearly free because of the cache, not the tuning.
  // Flag its speed/cost cells so nobody credits icp.yaml for them.
  const cachedVsCold = tuned && mFirst.runType === "cold" && mLatest.runType !== "cold";
  const SPEED_COST = new Set(["p50 submit → decision", "p95 submit → decision", "Slowest lead", "Apollo credits per lead", "Claude cost per lead"]);
  const rowsLatest = metricRows(tuned ? mLatest : mFirst).map(([k, v]) => [k, cachedVsCold && SPEED_COST.has(k) ? `${v} †` : v]);
  const table = rowsFirst
    .map(([name, a], i) => (tuned ? `| ${name} | ${a} | ${rowsLatest[i][1]} | ${i === 0 ? clay : "–"} |` : `| ${name} | ${a} | ${i === 0 ? clay : "–"} |`))
    .join("\n");

  const shown = tuned ? latest : first;
  return `# Doorman eval results

_Generated by \`scripts/eval.ts\`. The leads are real people, so this file shows aggregates only, and their names,
emails, and companies stay in the gitignored \`data/\` folder._

- **Leads:** ${mFirst.n} real leads, labeled great, okay, or bad by hand before Doorman saw them
- **First run:** ${first.startedAt} against a Vercel preview deployment, ${mFirst.runType}
${tuned ? `- **Latest run:** ${latest.startedAt}, after editing \`icp.yaml\`, ${mLatest.runType}\n` : ""}- **Timing:** The eval script times each lead from submit to decision, as a visitor's browser would (network included)

${header}
${table}

${cachedVsCold ? "† Cached rerun: enrichment came from the cache, so it's faster and cheaper than a real visitor. Compare speed and cost using the first-run column; compare accuracy across both.\n\n" : ""}## Where Doorman disagreed with the labels${tuned ? " (latest run)" : ""}

${confusionTable(tuned ? mLatest : mFirst)}

${mismatchSummary(shown.results)}

## Caveats

- **${mFirst.n} leads is a small sample.** One lead is ${pct(1 / Math.max(mFirst.n, 1))} of accuracy.
- **One person labeled them**, against the ICP in icp.yaml at the time.
${tuned ? "- **The \"after tuning\" column is optimistic.** I tuned `icp.yaml` on these same leads, so the first-run column is the honest number.\n" : ""}- **Cold vs. cached:** ${mFirst.runType === "cold"
    ? "The first run paid for real Apollo lookups, so its timings include them. Reruns reuse the cache (free and faster), so their timings aren't cold-start numbers."
    : `The first run was a "${mFirst.runType}", so the cache supplied some or all of its enrichment and its timings are faster than a brand-new visitor would see.`}
- **Cost:** Apollo credits per lead plus Claude dollars per lead, because the dollar value of a credit depends on
  your Apollo plan. To convert, multiply credits per lead by your price per credit (your plan's monthly price ÷ its
  monthly credits) and add the Claude cost.
${holdout.length ? renderHoldout(holdout, latest.icpYamlSha, mFirst, mLatest) : ""}`;
}

function renderDetail(run: Run): string {
  const m = computeMetrics(run.results, run.apolloCreditUsd);
  const lines = run.results.map((r) =>
    `| ${r.row} | ${r.domain} | ${r.label} | ${r.predicted ?? "ERROR"} | ${r.correct ? "✓" : "✗"} | ${r.score ?? "–"} | ${secs(r.clientMs)} | ${r.enrichmentSource ?? "–"} | ${r.fallbackReason ?? r.cappedBy ?? ""} | ${usd(r.costUsd ?? NaN)} | ${(r.error ?? r.reason ?? "").replace(/\|/g, "/")} |`,
  );
  return `# Eval run ${run.startedAt} (PRIVATE: real leads, keep out of git)

${metricRows(m).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

| CSV row | Domain | Label | Doorman | | Score | Time | Enrichment | Fallback / cap | Cost | Reason / error |
|---|---|---|---|---|---|---|---|---|---|---|
${lines.join("\n")}
`;
}

// ---------- main ----------

async function main() {
  process.loadEnvFile(".env.local");
  const base = arg("base")?.replace(/\/$/, "") ?? die("pass --base <url> (the Vercel preview URL)");
  const file = arg("file", "data/leads/test-leads.csv")!;
  const mode = arg("mode", "apollo")!;
  const set = arg("set", "tuning") as "tuning" | "holdout";
  if (set !== "tuning" && set !== "holdout") die("--set must be tuning or holdout");
  if (mode !== "apollo") die("only --mode apollo is measured; Clay mode needs a Clay plan with Webhook + HTTP API");

  const leads = readLeads(file);
  const headers = requestHeaders(base, mode);
  const run: Run = {
    startedAt: new Date().toISOString(),
    base,
    mode,
    file,
    set,
    icpYamlSha: decisionRulesSha(readFileSync("icp.yaml", "utf8")),
    apolloCreditUsd: parseConfig(readFileSync("icp.yaml", "utf8")).pricing.apollo_credit_usd,
    results: [],
  };

  console.log(`Running ${leads.length} leads against ${base} (${mode} mode), one at a time...`);
  for (const lead of leads) {
    const r = await runLead(lead, base, headers);
    run.results.push(r);
    console.log(`  row ${String(r.row).padStart(2)}  ${r.label.padEnd(5)} → ${(r.predicted ?? "ERROR").padEnd(5)} ${r.correct ? "✓" : "✗"}  ${secs(r.clientMs)}${r.error ? `  ${r.error}` : ""}`);
  }

  await new Promise((r) => setTimeout(r, 1500)); // let the last after() writes land
  await readBack(run.results);

  const dir = "data/eval-runs";
  mkdirSync(dir, { recursive: true });
  const stamp = run.startedAt.replace(/[:.]/g, "-");
  writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(run, null, 2));
  writeFileSync(path.join(dir, `${stamp}.md`), renderDetail(run));

  // results.md: the tuning set's first vs. latest run, plus the holdout section.
  // Older runs have no `set`; they were all tuning runs.
  const all = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Run)
    .filter((r) => r.mode === mode);
  const tuningAll = all.filter((r) => (r.set ?? "tuning") === "tuning");
  const tuningFile = tuningAll.at(-1)?.file;
  const tuningRuns = tuningAll.filter((r) => r.file === tuningFile && r.results.length === tuningAll.at(-1)!.results.length);
  const holdoutRuns = all.filter((r) => r.set === "holdout" && r.file === (set === "holdout" ? file : r.file));
  if (tuningRuns.length) writeFileSync(arg("out", "docs/results.md")!, renderResults(tuningRuns, holdoutRuns));

  const m = computeMetrics(run.results, run.apolloCreditUsd);
  console.log(`\n${metricRows(m).map(([k, v]) => `${k.padEnd(40)} ${v}`).join("\n")}`);
  console.log(`\nPer-lead detail: ${dir}/${stamp}.md (private)\nSummary:         ${arg("out", "docs/results.md")}`);
}

if (process.argv[1]?.endsWith("eval.ts")) main().catch((err) => die(err instanceof Error ? err.message : String(err)));
