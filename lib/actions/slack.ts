import type { Enrichment } from "../enrich/types";
import type { Lead } from "../lead";
import type { MessageReading } from "../message";

export type SlackOutcome = "sent" | "failed" | "skipped_no_webhook" | "skipped_muted";

// Visitor-typed text goes into Slack, where "<!channel>" or "<https://evil|click>"
// would ping everyone or disguise a link. Slack's rule: escape &, <, >.
export function slackEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildSlackMessage(
  lead: Lead,
  data: Enrichment,
  score: number,
  reason: string,
  reading?: Pick<MessageReading, "useCase" | "buyingSignal"> | null,
) {
  const title = data.person.title ?? lead.role;
  const company = data.company?.name ?? lead.company;
  const facts = [
    data.company?.employees ? `${data.company.employees.toLocaleString("en-US")} employees` : null,
    data.company?.industry,
    data.company?.fundingStage,
  ].filter(Boolean);
  const e = slackEscape;
  const who = `${e(lead.name)}${title ? `, ${e(title)}` : ""} at ${e(company)}`;

  return {
    // Shown in notifications and on clients that can't render blocks.
    text: `Great-fit demo request: ${who} (${score}/100)`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: "New great-fit demo request", emoji: true } },
      {
        type: "section",
        text: { type: "mrkdwn", text: `*${who}*\n${e(reason)}` },
        fields: [
          { type: "mrkdwn", text: `*Fit score*\n${score}/100` },
          { type: "mrkdwn", text: `*Email*\n${e(lead.email)}` },
          ...(facts.length ? [{ type: "mrkdwn", text: `*Company*\n${e(facts.join(" · "))}` }] : []),
          ...(lead.team_size ? [{ type: "mrkdwn", text: `*Team size (form)*\n${e(lead.team_size)}` }] : []),
          ...(reading?.useCase ? [{ type: "mrkdwn", text: `*Use case*\n${e(reading.useCase)}` }] : []),
          ...(reading?.buyingSignal ? [{ type: "mrkdwn", text: `*Buying signal*\n${reading.buyingSignal}` }] : []),
        ],
      },
      ...(lead.need
        ? [{ type: "context", elements: [{ type: "mrkdwn", text: `"${e(lead.need.slice(0, 280))}"` }] }]
        : []),
      { type: "context", elements: [{ type: "mrkdwn", text: "Doorman showed them your booking calendar." }] },
    ],
  };
}

type SlackText = { text: string };
type SlackBlock = { type: string; text?: SlackText; fields?: SlackText[]; elements?: SlackText[] };

// The alert as plain text, the way it reads in Slack: "*Fit score*\n100/100"
// becomes "Fit score: 100/100". For the demo's sales view, which is plain text.
export function slackPreview(message: { blocks: SlackBlock[] }): string {
  const plain = (s: string) => s.replace(/\*([^*\n]+)\*/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return message.blocks
    .flatMap((b) => [
      ...(b.text ? [plain(b.text.text)] : []),
      ...(b.fields ?? []).map((f) => plain(f.text).replace("\n", ": ")),
      ...(b.elements ?? []).map((e) => plain(e.text)),
    ])
    .join("\n");
}

// DOORMAN_DEMO_SLACK=true: great-fit sample leads post their Slack alert for
// real, so a local demo can show it landing. Never on in production: anyone
// can click a sample there, so it's ignored even if someone sets it.
export function demoSlackEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DOORMAN_DEMO_SLACK === "true" && env.NODE_ENV !== "production" && env.VERCEL_ENV !== "production";
}

// Posts to a Slack incoming webhook. Never throws: a Slack outage must not
// affect the visitor or lose the lead (it's already in Supabase).
export async function sendSlackAlert(message: object): Promise<SlackOutcome> {
  // DOORMAN_SLACK_MUTE=1 silences every Slack post (tests, local runs, demos).
  if (process.env.DOORMAN_SLACK_MUTE === "1") return "skipped_muted";
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return "skipped_no_webhook";
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return "sent";
    // The webhook URL is a secret, so log only the status and Slack's error code.
    console.error("[doorman] Slack alert failed: HTTP", res.status, (await res.text()).slice(0, 100));
  } catch (err) {
    console.error("[doorman] Slack alert failed:", err instanceof Error ? err.name : "unknown");
  }
  return "failed";
}
