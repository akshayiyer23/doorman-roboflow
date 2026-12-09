import { after, type NextRequest } from "next/server";
import { corsHeaders, isAllowedOrigin } from "@/lib/cors";
import { parseLead } from "@/lib/lead";
import { processLead, type LeadContext } from "@/lib/pipeline";
import { safeEqual } from "@/lib/sign";
import { sweepStalePending } from "@/lib/sweep";

export async function OPTIONS(req: NextRequest) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

// scripts/eval.ts sends `x-doorman-eval: <DOORMAN_EVAL_SECRET>` to pick the
// mode per request and to skip Slack/drafts. Without the secret, these
// headers are ignored, so visitors can't switch modes.
function evalOverrides(req: NextRequest): Pick<LeadContext, "mode" | "isEval"> {
  const secret = process.env.DOORMAN_EVAL_SECRET;
  const given = req.headers.get("x-doorman-eval");
  if (!secret || !given || !safeEqual(given, secret)) return {};
  const mode = req.headers.get("x-doorman-mode");
  return { isEval: true, ...(mode === "apollo" || mode === "clay" ? { mode } : {}) };
}

export async function POST(req: NextRequest) {
  const headers = corsHeaders(req);

  if (!isAllowedOrigin(req)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400, headers });
  }

  const parsed = parseLead(body);
  if (!parsed.ok) {
    return Response.json({ error: "invalid_fields", fields: parsed.fields }, { status: 400, headers });
  }

  // Bots get a normal-looking reply but nothing is saved or spent.
  if (parsed.isBot) {
    return Response.json({ status: "received" }, { headers });
  }

  after(() => sweepStalePending(req.nextUrl.origin).catch(() => 0));
  try {
    // Only the outcome goes back to the browser. Enrichment data stays on the
    // server: anyone can type anyone's email into a public form.
    const result = await processLead(parsed.lead, { origin: req.nextUrl.origin, ...evalOverrides(req) });
    if (result.status === "pending") {
      // Clay mode: the embed polls /api/lead/<id>?token=<readToken> until decided.
      return Response.json({ leadId: result.leadId, status: "pending", readToken: result.readToken, retryAfterMs: 1000 }, { headers });
    }
    after(result.runActions);
    // salesView is set only for the demo page's sample leads.
    const salesView = result.salesView ? { salesView: result.salesView } : {};
    return Response.json({ leadId: result.leadId, status: "decided", action: result.action, ...salesView }, { headers });
  } catch (err) {
    console.error("[doorman] could not save lead:", err instanceof Error ? err.message : err);
    return Response.json({ error: "save_failed" }, { status: 500, headers });
  }
}
