import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig } from "@/lib/config";
import { isPersonalEmail } from "@/lib/email";
import { parseLead } from "@/lib/lead";
import { buildSalesView } from "@/lib/sales-view";
import { isPersonalSample, isSampleLead, SAMPLE_DOMAIN, SAMPLE_LEADS, sampleEnrichment } from "@/lib/samples";
import { decidePath, scoreLead } from "@/lib/score";

const config = parseConfig(readFileSync("icp.yaml", "utf8"));

// What embed.js sends for a sample: its message as `need`; the phone stays on the page.
function asLead(form: (typeof SAMPLE_LEADS)[number]["form"]) {
  const parsed = parseLead({ name: form.name, email: form.email, need: form.message });
  if (!parsed.ok) throw new Error(`invalid sample ${form.email}`);
  return parsed.lead;
}

describe("demo-page sample leads", () => {
  const enriched = SAMPLE_LEADS.flatMap((s) => (s.enrichment ? [[s.expect, s.form, s.enrichment] as const] : []));
  it.each(enriched)("the %s sample lands on its path through the real rules", (expected, form, enrichment) => {
    const scored = scoreLead(asLead(form), enrichment, config.scoring, config.message);
    expect(decidePath(scored, enrichment, config).path).toBe(expected);
  });

  it("the sample without enrichment stands in for a personal email: bad, never scored", () => {
    const personal = SAMPLE_LEADS.filter((s) => s.enrichment === null);
    expect(personal.map((s) => s.expect)).toEqual(["bad"]);
    for (const s of personal) expect(isPersonalSample(s.form.email)).toBe(true);
    for (const s of SAMPLE_LEADS.filter((s) => s.enrichment)) expect(isPersonalSample(s.form.email)).toBe(false);
    expect(isPersonalSample("jordan@gmail.com")).toBe(false);
  });

  it("are valid form submissions, not personal emails, and on a reserved .example domain", () => {
    for (const s of SAMPLE_LEADS) {
      expect(asLead(s.form).need).toBe(s.form.message);
      expect(isPersonalEmail(s.form.email, config.personal_email_domains)).toBe(false);
      expect(s.form.email.endsWith(`@${SAMPLE_DOMAIN}`)).toBe(true);
    }
    expect(SAMPLE_DOMAIN.endsWith(".example")).toBe(true);
  });

  it("Dana's message earns the keyword bonus, and so does Sam's without reaching great", () => {
    const [dana, sam] = SAMPLE_LEADS;
    expect(scoreLead(asLead(dana.form), dana.enrichment!, config.scoring, config.message)).toMatchObject({ score: 100, bonus: { keyword: "defect" } });
    expect(scoreLead(asLead(sam.form), sam.enrichment!, config.scoring, config.message)).toMatchObject({ score: 75, bonus: { points: 5, keyword: "robot" } });
  });

  it("are recognized case-insensitively, and nothing else is", () => {
    expect(sampleEnrichment("DANA@samples.doorman.example")).not.toBeNull();
    expect(sampleEnrichment("dana@northline.com")).toBeNull();
  });
});

describe("the demo's sales view", () => {
  const view = (s: (typeof SAMPLE_LEADS)[number], reading = { useCase: "railcar wheel defect detection", buyingSignal: "high" as const }) => {
    const lead = asLead(s.form);
    const scored = s.enrichment ? scoreLead(lead, s.enrichment, config.scoring, config.message) : null;
    const path = s.enrichment && scored ? decidePath(scored, s.enrichment, config).path : "bad";
    return buildSalesView({ lead, path, scored, reason: "Senior CV engineer at Northline Rail.", reading: s.enrichment ? reading : null, enriched: s.enrichment });
  };

  it("is for every sample, including the personal-email one, and nobody else", () => {
    for (const s of SAMPLE_LEADS) expect(isSampleLead(s.form.email)).toBe(true);
    expect(isSampleLead("dana@northline.com")).toBe(false);
  });

  it("great: score, path, reason, reading, bonus, and the Slack alert sales would get", () => {
    const v = view(SAMPLE_LEADS[0]);
    expect(v).toMatchObject({
      score: 100, path: "great", reason: "Senior CV engineer at Northline Rail.",
      useCase: "railcar wheel defect detection", buyingSignal: "high", bonus: { points: 5, keyword: "defect" },
    });
    expect(v.slack).toContain("New great-fit demo request");
    expect(v.slack).toContain("Dana Sample, Senior Computer Vision Engineer at Northline Rail");
    expect(v.slack).toContain("Fit score: 100/100");
    expect(v.slack).toContain("Use case: railcar wheel defect detection");
    expect(v.slack).not.toMatch(/\*|&lt;|&amp;/);
    // The use case has its own line, so the reason line doesn't repeat it.
    expect(v.slack!.match(/railcar wheel defect detection/g)).toHaveLength(1);
  });

  it("okay and bad: no Slack alert; the personal-email sample is never scored", () => {
    expect(view(SAMPLE_LEADS[1])).toMatchObject({ score: 75, path: "okay", slack: null, bonus: { keyword: "robot" } });
    expect(view(SAMPLE_LEADS[2])).toMatchObject({ score: null, path: "bad", useCase: null, buyingSignal: null, bonus: { points: 0 }, slack: null });
  });
});
