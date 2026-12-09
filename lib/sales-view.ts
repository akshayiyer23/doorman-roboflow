import { buildSlackMessage, slackPreview } from "./actions/slack";
import type { Enrichment } from "./enrich/types";
import type { Lead } from "./lead";
import type { MessageReading } from "./message";
import type { Path, ScoreResult } from "./score";

// Demo only: what sales would see for a lead, shown under the result for
// sample leads. Real submissions never get this; the score, reason, and
// enrichment stay on the server (see lib/result.ts).
export type SalesView = {
  score: number | null; // null: never scored (personal email, or enrichment failed)
  path: Path;
  reason: string;
  useCase: string | null;
  buyingSignal: MessageReading["buyingSignal"];
  bonus: { points: number; keyword: string | null };
  slack: string | null; // null: only great fits alert sales
};

export function buildSalesView(input: {
  lead: Lead;
  path: Path;
  scored: ScoreResult | null;
  reason: string;
  reading: Pick<MessageReading, "useCase" | "buyingSignal"> | null;
  enriched: Enrichment | null;
}): SalesView {
  const { lead, path, scored, reason, reading, enriched } = input;
  return {
    score: scored?.score ?? null,
    path,
    reason,
    useCase: reading?.useCase ?? null,
    buyingSignal: reading?.buyingSignal ?? null,
    bonus: scored?.bonus ?? { points: 0, keyword: null },
    slack: path === "great" && enriched && scored ? slackPreview(buildSlackMessage(lead, enriched, scored.score, reason, reading)) : null,
  };
}
