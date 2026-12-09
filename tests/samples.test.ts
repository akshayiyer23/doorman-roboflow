import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig } from "@/lib/config";
import { isPersonalEmail } from "@/lib/email";
import { parseLead } from "@/lib/lead";
import { isPersonalSample, SAMPLE_DOMAIN, SAMPLE_LEADS, sampleEnrichment } from "@/lib/samples";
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
