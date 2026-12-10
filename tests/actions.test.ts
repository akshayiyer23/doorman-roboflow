import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();
vi.mock("@/lib/db", () => ({ db: () => ({ from: () => ({ upsert }) }) }));
const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {}
  class Anthropic { static APIError = APIError; messages = { create }; }
  return { default: Anthropic };
});

const { parseConfig } = await import("@/lib/config");
const { buildAction, normalizeCalLink } = await import("@/lib/result");
const { buildSlackMessage, demoSlackEnabled, sendSlackAlert, slackEscape, slackPreview } = await import("@/lib/actions/slack");
const { createFollowupDrafts, templateDrafts, templateVars } = await import("@/lib/actions/followups");
type Lead = import("@/lib/lead").Lead;
type Enrichment = import("@/lib/enrich/types").Enrichment;

const config = parseConfig(readFileSync("icp.yaml", "utf8"));
const lead: Lead = { name: "Ada Example", email: "ada@acme-example.com", company: "Acme", role: "VP Data", need: "Our dashboards disagree on revenue." };
const data: Enrichment = {
  personFound: true,
  person: { title: "VP Data", seniority: "vp", departments: [] },
  company: { name: "Acme Inc", domain: "acme-example.com", employees: 120, industry: "computer software", industries: [], keywords: [],
    fundingStage: "Series A", totalFundingUsd: null, foundedYear: null, annualRevenueUsd: null },
};

beforeEach(() => { upsert.mockReset().mockResolvedValue({ error: null }); create.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("buildAction: the 4 result actions", () => {
  const opts = { personalEmail: false, origin: "https://doorman.example", envCalLink: "ada/30min" };

  it("shipped config: great → embed, okay → message, bad → reject (today's behavior)", () => {
    expect(buildAction("great", opts, config.actions)).toMatchObject({ path: "great", type: "embed", calLink: "ada/30min" });
    expect(buildAction("okay", opts, config.actions)).toMatchObject({ path: "okay", type: "message" });
    expect(buildAction("bad", opts, config.actions)).toMatchObject({
      path: "bad", type: "reject",
      button: { label: "Start for free", url: "https://app.roboflow.com/" },
      link: { label: "Read the docs", url: "https://docs.roboflow.com/" },
    });
  });

  it("never sends the score or reason to the browser", () => {
    for (const p of ["great", "okay", "bad"] as const) expect(JSON.stringify(buildAction(p, opts, config.actions))).not.toMatch(/score|reason/i);
  });

  it("embed: a per-config cal_link beats the env var; no link at all falls back to a message", () => {
    const actions = { ...config.actions, great: { type: "embed" as const, headline: "H", message: "M", cal_link: "https://cal.com/team/intro" } };
    expect(buildAction("great", opts, actions).calLink).toBe("team/intro");
    expect(buildAction("great", { ...opts, envCalLink: undefined }, config.actions)).toMatchObject({ type: "message" });
  });

  it("redirect: makes the URL absolute and sends no button", () => {
    const actions = { ...config.actions, okay: { type: "redirect" as const, url: "/thanks", headline: "One moment..." } };
    expect(buildAction("okay", opts, actions)).toEqual({ path: "okay", type: "redirect", headline: "One moment...", url: "https://doorman.example/thanks" });
  });

  it("reject: offers the work-email retry only to personal emails", () => {
    expect(buildAction("bad", opts, config.actions)).not.toHaveProperty("retry");
    expect(buildAction("bad", { ...opts, personalEmail: true }, config.actions).retry).toMatch(/work email/);
  });

  it("reject: a secondary link only when both label and url are set, made absolute", () => {
    const bad = { type: "reject" as const, headline: "H", message: "M" };
    expect(buildAction("bad", opts, { ...config.actions, bad: { ...bad, link_label: "Docs" } })).not.toHaveProperty("link");
    expect(buildAction("bad", opts, { ...config.actions, bad: { ...bad, link_label: "Docs", link_url: "/docs" } }).link)
      .toEqual({ label: "Docs", url: "https://doorman.example/docs" });
  });

  it("message: a button only when both label and url are set", () => {
    const actions = { ...config.actions, okay: { type: "message" as const, headline: "H", message: "M", button_label: "Read docs" } };
    expect(buildAction("okay", opts, actions)).not.toHaveProperty("button");
  });

  it.each([
    ["akshay-iyer-uefzeh/30min", "akshay-iyer-uefzeh/30min"],
    ["https://cal.com/akshay-iyer-uefzeh/30min/", "akshay-iyer-uefzeh/30min"],
    ["cal.com/ada/intro", "ada/intro"],
    ["  ", undefined],
    [undefined, undefined],
  ])("normalizeCalLink(%s)", (input, out) => expect(normalizeCalLink(input)).toBe(out));
});

describe("Slack alert", () => {
  it("escapes visitor text so it can't @channel or disguise links", () => {
    const evil: Lead = { ...lead, name: "<!channel> Eve", need: "<https://evil.example|click me> & more" };
    const json = JSON.stringify(buildSlackMessage(evil, data, 92, "VP Data at a Series A software company."));
    expect(json).not.toContain("<!channel>");
    expect(json).not.toContain("<https://evil");
    expect(json).toContain("&lt;!channel&gt; Eve");
    expect(slackEscape("a & <b>")).toBe("a &amp; &lt;b&gt;");
  });

  it("shows the use case and buying signal from the message, escaped", () => {
    const blocks = JSON.stringify(buildSlackMessage(lead, data, 92, "Textbook buyer.", { useCase: "defect <!here> detection", buyingSignal: "high" }).blocks);
    expect(blocks).toContain("*Use case*\\ndefect &lt;!here&gt; detection");
    expect(blocks).toContain("*Buying signal*\\nhigh");
    expect(JSON.stringify(buildSlackMessage(lead, data, 92, "Textbook buyer.").blocks)).not.toContain("Use case");
  });

  it("includes who, score, reason, and company facts", () => {
    const msg = buildSlackMessage(lead, data, 92, "Textbook buyer.");
    expect(msg.text).toBe("Great-fit demo request: Ada Example, VP Data at Acme Inc (92/100)");
    expect(JSON.stringify(msg.blocks)).toContain("120 employees · computer software · Series A");
  });

  it("writes big headcounts with commas, in the alert and its preview", () => {
    const big = { ...data, company: { ...data.company!, employees: 156000 } };
    expect(JSON.stringify(buildSlackMessage(lead, big, 92, "Textbook buyer.").blocks)).toContain("156,000 employees");
    expect(slackPreview(buildSlackMessage(lead, big, 92, "Textbook buyer."))).toContain("Company: 156,000 employees");
  });

  it("previews as plain text: bold and escapes removed, fields as 'Label: value'", () => {
    const text = slackPreview(buildSlackMessage({ ...lead, need: "a & <b>" }, data, 92, "Textbook buyer."));
    expect(text.split("\n").slice(0, 4)).toEqual(["New great-fit demo request", "Ada Example, VP Data at Acme Inc", "Textbook buyer.", "Fit score: 92/100"]);
    expect(text).toContain('"a & <b>"');
  });

  it("DOORMAN_DEMO_SLACK: off by default, on only for exactly 'true', never in production", () => {
    expect(demoSlackEnabled({})).toBe(false);
    expect(demoSlackEnabled({ DOORMAN_DEMO_SLACK: "1" })).toBe(false);
    expect(demoSlackEnabled({ DOORMAN_DEMO_SLACK: "true", NODE_ENV: "development" })).toBe(true);
    expect(demoSlackEnabled({ DOORMAN_DEMO_SLACK: "true", NODE_ENV: "production" })).toBe(false);
    expect(demoSlackEnabled({ DOORMAN_DEMO_SLACK: "true", NODE_ENV: "development", VERCEL_ENV: "production" })).toBe(false);
  });

  it("skips quietly without a webhook, reports failures, never throws", async () => {
    vi.stubEnv("SLACK_WEBHOOK_URL", "");
    expect(await sendSlackAlert({})).toBe("skipped_no_webhook");

    vi.stubEnv("SLACK_WEBHOOK_URL", "https://hooks.slack.example/secret");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("ok")));
    expect(await sendSlackAlert({})).toBe("sent");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("invalid_payload", { status: 400 })));
    expect(await sendSlackAlert({})).toBe("failed");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("network down")));
    expect(await sendSlackAlert({})).toBe("failed");
  });
});

describe("follow-up drafts", () => {
  it("fills every placeholder from the lead", () => {
    const drafts = templateDrafts(templateVars(lead, data, config.followups), config.followups);
    expect(drafts.map((d) => [d.step, d.send_after_days])).toEqual([[1, 1], [2, 4], [3, 10]]);
    for (const d of drafts) expect(d.subject + d.body).not.toMatch(/\{\{|\}\}/);
    expect(drafts[0].subject).toBe("Roboflow for Acme"); // the name they typed, not Apollo's "Acme Inc"
    expect(drafts[0].body).toContain('Hi Ada,');
    expect(drafts[0].body).toContain('You mentioned "our dashboards disagree on revenue". Roboflow takes a team from labeled images');
  });

  it("reads like a person wrote it: no stock openers, one ask, short", () => {
    const drafts = templateDrafts(templateVars(lead, data, config.followups), config.followups);
    for (const d of drafts) {
      const text = `${d.subject}\n${d.body}`;
      expect(text).not.toMatch(/hope this (email )?finds you|circling back|circle back|touching base|touch base|just checking in|quick follow-up|close the loop/i);
      expect((d.body.match(/\?/g) ?? []).length).toBeLessThanOrEqual(1);
      expect(d.body.split(/\s+/).length).toBeLessThan(60);
    }
  });

  it("un-wraps template line breaks but keeps paragraphs", () => {
    const body = templateDrafts(templateVars(lead, data, config.followups), config.followups)[0].body;
    const paragraphs = body.split("\n\n");
    expect(paragraphs[0]).toBe("Hi Ada,");
    expect(paragraphs.at(-1)).toBe("Akshay");
    for (const p of paragraphs) expect(p).not.toContain("\n");
  });

  it("uses the fallback phrase when the visitor didn't say what they need", () => {
    const drafts = templateDrafts(templateVars({ ...lead, need: undefined }, null, config.followups), config.followups);
    expect(drafts[0].body).toContain("You mentioned getting a computer vision model into production. Roboflow takes");
    expect(drafts[0].subject).toBe("Roboflow for Acme");
  });

  it("saves 3 drafts and never sets a status (the table only allows 'draft')", async () => {
    const out = await createFollowupDrafts("lead-1", lead, data, config);
    expect(out).toMatchObject({ status: "created", count: 3, writer: "template", inputTokens: 0 });
    const rows = upsert.mock.calls[0][0];
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).not.toHaveProperty("status");
    expect(create).not.toHaveBeenCalled(); // templates by default: no AI cost
  });

  it("AI writer: uses Claude's drafts when valid, templates when not", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    const aiConfig = { ...config, followups: { ...config.followups, writer: "ai" as const } };
    const good = [1, 2, 3].map((i) => ({ subject: `Subject ${i}`, body: `Personalized body number ${i} for Ada at Acme.` }));
    create.mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify(good) }], stop_reason: "end_turn", usage: { input_tokens: 700, output_tokens: 400 } });
    expect(await createFollowupDrafts("lead-2", lead, data, aiConfig)).toMatchObject({ writer: "ai", inputTokens: 700 });
    expect(upsert.mock.calls[0][0][1]).toMatchObject({ step: 2, subject: "Subject 2", send_after_days: 4 });

    create.mockResolvedValueOnce({ content: [{ type: "text", text: "not json" }], stop_reason: "end_turn", usage: { input_tokens: 700, output_tokens: 50 } });
    expect(await createFollowupDrafts("lead-3", lead, data, aiConfig)).toMatchObject({ writer: "template", count: 3, outputTokens: 50 });
  });
});
