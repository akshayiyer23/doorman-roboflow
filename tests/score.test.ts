import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig, type IcpConfig } from "@/lib/config";
import type { Enrichment } from "@/lib/enrich/types";
import { decidePath, guessSeniority, pathForScore, scoreLead, teamSizeFromForm } from "@/lib/score";

const config = parseConfig(readFileSync("icp.yaml", "utf8"));

function enrichment(overrides: { person?: Partial<Enrichment["person"]>; company?: Partial<NonNullable<Enrichment["company"]>> | null } = {}): Enrichment {
  return {
    personFound: Boolean(overrides.person),
    person: { title: null, seniority: null, departments: [], ...overrides.person },
    company:
      overrides.company === null
        ? null
        : {
            name: "Acme", domain: "acme-example.com", employees: null, industry: null, industries: [], keywords: [],
            fundingStage: null, totalFundingUsd: null, foundedYear: null, annualRevenueUsd: null, ...overrides.company,
          },
  };
}

type TestLead = { role?: string; team_size?: string; need?: string };
const score = (lead: TestLead, data: Enrichment) => scoreLead(lead, data, config.scoring, config.message);

describe("scoreLead with the shipped icp.yaml", () => {
  it("gives an ideal lead 100 and routes it great", () => {
    const r = score({}, enrichment({
      person: { title: "VP of Computer Vision", seniority: "vp" },
      company: { employees: 12000, industry: "automotive", fundingStage: "IPO" },
    }));
    expect(r.score).toBe(100);
    expect(pathForScore(r.score, config.thresholds)).toBe("great");
  });

  it("routes a decent-but-not-ideal lead to okay", () => {
    const r = score({}, enrichment({
      person: { title: "Engineering Manager", seniority: "manager" },
      company: { employees: 3000, industry: "information technology & services" },
    }));
    // size 28 + industry other 4 + seniority 22 + role other 2 + funding 15 (unknown, but 1,000+ people: mature)
    expect(r.score).toBe(71);
    expect(pathForScore(r.score, config.thresholds)).toBe("okay");
  });

  it("routes a poor fit to bad", () => {
    const r = score({}, enrichment({
      person: { title: "Marketing Intern", seniority: "intern" },
      company: { employees: 5, industry: "hospitality" },
    }));
    // size 3 + industry other 4 + seniority 0 + role other 2 + funding unknown 6
    expect(r.score).toBe(15);
    expect(pathForScore(r.score, config.thresholds)).toBe("bad");
  });

  it("puts a lead we know nothing about exactly on the okay line", () => {
    const r = score({}, enrichment({ company: null }));
    expect(r.score).toBe(config.thresholds.okay);
    expect(r.breakdown.every((s) => s.source === "none")).toBe(true);
  });

  it("falls back to the form's team size and role when Apollo lacks them", () => {
    const r = score({ role: "Head of Quality", team_size: "51-200" }, enrichment({ company: null }));
    const bySignal = Object.fromEntries(r.breakdown.map((s) => [s.signal, s]));
    expect(bySignal.company_size).toMatchObject({ value: 126, points: 15, source: "form" });
    expect(bySignal.seniority).toMatchObject({ value: "head", points: 25, source: "form" });
    expect(bySignal.role).toMatchObject({ points: 10, source: "form" });
  });

  it("matches industry on Apollo keywords too, not just the industry label", () => {
    const r = score({}, enrichment({ company: { industry: "consulting", keywords: ["robotics", "b2b"] } }));
    expect(r.breakdown.find((s) => s.signal === "industry")).toMatchObject({ points: 20, value: "robotics" });
  });

  it("matches role keywords as whole words only", () => {
    const r = score({}, enrichment({ person: { title: "Bilingual Sales Rep" } }));
    expect(r.breakdown.find((s) => s.signal === "role")?.points).toBe(config.scoring.role.other);
  });

  it("reads funding stages regardless of capitalisation", () => {
    const r = score({}, enrichment({ company: { fundingStage: "Series B" } }));
    expect(r.breakdown.find((s) => s.signal === "funding")?.points).toBe(10);
  });

  it("never leaves 0-100, and every signal stays within its weight", () => {
    const r = score({}, enrichment({ person: { seniority: "founder" }, company: { employees: 1_000_000 } }));
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    for (const s of r.breakdown) expect(s.points).toBeLessThanOrEqual(s.max);
  });
});

// Scores the lead and applies the path caps, like the pipeline does.
const decide = (lead: TestLead, data: Enrichment) => decidePath(score(lead, data), data, config);

// A dream company: 12,000 employees, automotive, public.
const dreamCompany = { employees: 12000, industry: "automotive", fundingStage: "IPO" };

describe("shipped rules: individual contributors can be great", () => {
  it("routes an engineer at a dream company to great, uncapped", () => {
    const data = enrichment({ person: { title: "Computer Vision Engineer", seniority: "entry" }, company: dreamCompany });
    expect(score({}, data).score).toBe(90);
    expect(decide({}, data)).toEqual({ path: "great", cappedBy: null });
  });

  it("routes a senior IC to great too", () => {
    expect(decide({}, enrichment({ person: { title: "Senior Quality Engineer", seniority: "senior" }, company: dreamCompany })).path).toBe("great");
  });

  it("caps an intern at a dream company to okay, even when the score says great", () => {
    const data = enrichment({ person: { title: "Quality Intern", seniority: "intern" }, company: dreamCompany });
    const lead = { need: "Defect inspection on our production line." };
    expect(score(lead, data).score).toBe(80); // 75 + the message bonus
    expect(decide(lead, data)).toEqual({ path: "okay", cappedBy: "intern (intern)" });
  });

  it("didn't change any weights", () => {
    const weights = Object.fromEntries(Object.entries(config.scoring).map(([k, v]) => [k, v.weight]));
    expect(weights).toEqual({ company_size: 30, industry: 20, seniority: 25, role: 10, funding: 15 });
  });
});

describe("shipped rules: big companies count as mature without VC funding", () => {
  const fundingAt = (employees: number, fundingStage: string | null) =>
    score({}, enrichment({ company: { employees, industry: "automotive", fundingStage } })).breakdown.find((s) => s.signal === "funding")!;

  it("at 1,000+ people, unknown or debt funding scores like IPO", () => {
    expect(fundingAt(1000, null)).toMatchObject({ points: 15, value: "mature company, none reported" });
    expect(fundingAt(3000, "Debt Financing")).toMatchObject({ points: 15, value: "Debt Financing" });
    expect(fundingAt(3000, "IPO").points).toBe(15);
  });

  it("below 1,000 people, or with a known VC stage, nothing changes", () => {
    expect(fundingAt(999, null).points).toBe(6);
    expect(fundingAt(999, "Debt Financing").points).toBe(5);
    expect(fundingAt(3000, "Series A").points).toBe(5);
  });

  it("can't award more than the funding weight", () => {
    expect(() => parseConfig(readFileSync("icp.yaml", "utf8").replace("    mature_company:\n      employees_at_least: 1000\n      points: 15", "    mature_company:\n      employees_at_least: 1000\n      points: 16")))
      .toThrow(/awards 16 points but its weight is only 15/);
  });
});

describe("shipped rules: company size bands", () => {
  const sizeAt = (employees: number) => score({}, enrichment({ company: { employees } })).breakdown.find((s) => s.signal === "company_size")!.points;
  it.each([[10, 3], [11, 8], [50, 15], [201, 15], [1000, 15], [1001, 28], [5001, 30]])("%s employees -> %s points", (n, pts) => {
    expect(sizeAt(n)).toBe(pts);
  });
});

describe("shipped rules: companies of 10 or fewer are bad", () => {
  const founder = { title: "Founder", seniority: "founder" };
  const at = (employees: number | null) => decide({}, enrichment({ person: founder, company: { employees, industry: "retail" } }));

  it("10 or fewer -> bad, with the evidence", () => {
    expect(at(10)).toMatchObject({ path: "bad", cappedBy: "company of 10 or fewer (10 employees)" });
    expect(at(2).path).toBe("bad");
  });

  it("11 people, or an unknown size, isn't caught by it", () => {
    expect(at(11).cappedBy ?? "").not.toMatch(/10 or fewer/);
    expect(at(null).cappedBy ?? "").not.toMatch(/10 or fewer/);
  });
});

describe("shipped rules: companies under 50 people", () => {
  const vp = { title: "VP of Computer Vision", seniority: "vp" };
  // The message bonus lifts a 49-person company over the great line, so the cap is what stops it.
  const lead = { need: "Inspection cameras on our production line." };
  const at = (employees: number | null) => decide(lead, enrichment({ person: vp, company: { employees, industry: "automotive", fundingStage: "IPO" } }));

  it.each([[49, "okay"], [50, "great"], [50_000, "great"]])("%s employees -> %s", (n, path) => {
    expect(at(n as number).path).toBe(path);
  });

  it("explains which rule fired, with the evidence", () => {
    expect(at(30).cappedBy).toBe("company under 50 people (30 employees)");
  });

  it("needs evidence: unknown size is not capped", () => {
    expect(at(null).cappedBy).toBeNull();
  });
});

describe("shipped rules: industry only affects the score", () => {
  const vp = { title: "VP of Computer Vision", seniority: "vp" };
  const at = (industry: string | null) => enrichment({ person: vp, company: { employees: 12000, industry, fundingStage: "IPO" } });

  it.each(["computer software", null])("an off-list or unknown industry (%s) can still be great", (industry) => {
    expect(decide({}, at(industry))).toEqual({ path: "great", cappedBy: null });
  });

  it("an off-list industry scores lower", () => {
    const points = (industry: string) => score({}, at(industry)).breakdown.find((s) => s.signal === "industry")?.points;
    expect(points("computer software")).toBe(config.scoring.industry.other);
    expect(points("automotive")).toBe(20);
  });
});

// Cap conditions the shipped icp.yaml no longer uses, tested against rules
// written here so they keep working for other ICPs.
describe("path cap conditions", () => {
  const only = (cap: IcpConfig["path_caps"][number]) => ({ thresholds: config.thresholds, path_caps: [cap] });
  const decideWith = (cap: IcpConfig["path_caps"][number], lead: { role?: string }, data: Enrichment) => decidePath(score(lead, data), data, only(cap));

  describe("seniority", () => {
    const ic = { name: "individual contributor", when: { seniority: ["senior", "entry", "intern"] }, max_path: "okay" as const };

    it("caps an entry-level engineer at a dream company to okay", () => {
      const data = enrichment({ person: { title: "Computer Vision Engineer", seniority: "entry" }, company: dreamCompany });
      expect(decideWith(ic, {}, data)).toEqual({ path: "okay", cappedBy: "individual contributor (entry)" });
    });

    it("caps an IC guessed from the form's job title when Apollo has no person match", () => {
      expect(decideWith(ic, { role: "Analytics Engineer" }, enrichment({ company: dreamCompany })).path).toBe("okay");
    });

    it("leaves managers and above alone, and doesn't cap unknown seniority", () => {
      const manager = enrichment({ person: { title: "Quality Manager", seniority: "manager" }, company: dreamCompany });
      expect(decideWith(ic, {}, manager)).toEqual({ path: "great", cappedBy: null });
      expect(decideWith(ic, {}, enrichment({ company: dreamCompany })).cappedBy).toBeNull();
    });
  });

  describe("employees_above", () => {
    const big = { name: "company over 1,000 people", when: { employees_above: 1000 }, max_path: "okay" as const };
    const vp = { title: "VP of Computer Vision", seniority: "vp" };
    const at = (employees: number) => decideWith(big, {}, enrichment({ person: vp, company: { ...dreamCompany, employees } }));

    it("caps above the limit, with the evidence, and not at it", () => {
      expect(at(12000)).toEqual({ path: "okay", cappedBy: "company over 1,000 people (12000 employees)" });
      expect(at(1000).path).toBe("great");
    });
  });

  describe("industry_not_in", () => {
    const software = {
      name: "non-software industry",
      when: { industry_not_in: ["computer software", "information technology & services"] },
      max_path: "okay" as const,
    };
    const vp = { title: "VP of Computer Vision", seniority: "vp" };
    const company = (industry: string | null, industries: string[] = []) =>
      enrichment({ person: vp, company: { ...dreamCompany, industry, industries } });

    it.each(["computer software", "Information Technology & Services"])("lets %s through", (industry) => {
      expect(decideWith(software, {}, company(industry)).path).toBe("great");
    });

    it("uses the PRIMARY industry, not secondary tags", () => {
      const d = company("medical devices", ["medical devices", "computer software"]);
      expect(decideWith(software, {}, d)).toEqual({ path: "okay", cappedBy: "non-software industry (medical devices)" });
    });

    it("caps a company with no known industry (it can't show it belongs)", () => {
      expect(decideWith(software, {}, company(null)).cappedBy).toBe("non-software industry (industry unknown)");
    });
  });
});

describe("path caps: small local businesses are bad", () => {
  const owner = { title: "Owner", seniority: "owner" };
  const biz = (industry: string, employees: number | null) => decide({}, enrichment({ person: owner, company: { employees, industry } }));

  it.each(["consumer services", "restaurants", "food & beverages", "construction"])("%s under 50 people -> bad", (industry) => {
    expect(biz(industry, 12)).toMatchObject({ path: "bad", cappedBy: `local business (${industry}, 12 employees)` });
  });

  it("only applies under 50 people, and needs a known size", () => {
    expect(biz("restaurants", 50).path).not.toBe("bad");
    expect(biz("restaurants", null).path).not.toBe("bad");
  });

  it("the lowest cap wins when several match", () => {
    // Under 50 (okay) and local business (bad) both match: bad wins.
    expect(biz("restaurants", 18).cappedBy).toMatch(/^local business/);
  });
});

describe("path caps: general rules", () => {
  it("never raise a path: a bad score stays bad", () => {
    const d = enrichment({ person: { title: "Sales Intern", seniority: "intern" }, company: { employees: 4, industry: "hospitality" } });
    expect(decide({}, d).path).toBe("bad");
  });
});

describe("pathForScore", () => {
  it("uses inclusive lower bounds", () => {
    expect([80, 79, 40, 39].map((s) => pathForScore(s, config.thresholds))).toEqual(["great", "okay", "okay", "bad"]);
  });
});

describe("message bonus", () => {
  const decent = enrichment({ person: { title: "Engineering Manager", seniority: "manager" }, company: { employees: 3000, industry: "information technology & services" } });
  const base = score({}, decent).score;

  it("adds the bonus when the message mentions a keyword, plurals included", () => {
    const r = score({ need: "We want to detect defects on railcar wheels from our yard cameras." }, decent);
    expect(r.bonus).toEqual({ points: 5, keyword: "defect" });
    expect(r.score).toBe(base + 5);
  });

  it("matches phrases and whole words only", () => {
    expect(score({ need: "Counting boxes on a Production Line" }, decent).bonus.keyword).toBe("production line");
    expect(score({ need: "Our robotics team, in Plantation, FL" }, decent).bonus).toEqual({ points: 0, keyword: null });
    expect(score({ need: "PPE checks at the gate" }, decent).bonus.keyword).toBe("ppe");
  });

  it("adds nothing without a message, or without a message section in the config", () => {
    expect(score({}, decent).bonus).toEqual({ points: 0, keyword: null });
    expect(scoreLead({ need: "defect inspection" }, decent, config.scoring).bonus).toEqual({ points: 0, keyword: null });
  });

  it("never pushes a score past 100", () => {
    const ideal = enrichment({ person: { title: "VP of Computer Vision", seniority: "vp" }, company: dreamCompany });
    const r = score({ need: "defect inspection" }, ideal);
    expect(r).toMatchObject({ score: 100, bonus: { points: 0, keyword: "defect" } });
    const near = enrichment({ person: { title: "Director of Quality", seniority: "director" }, company: { ...dreamCompany, fundingStage: "Series B" } });
    expect(score({ need: "defect inspection" }, near)).toMatchObject({ score: 100, bonus: { points: 5 } }); // 95 + 5
  });
});

describe("guessSeniority", () => {
  it.each([
    ["VP of Engineering", "vp"],
    ["Head of Data", "head"],
    ["CTO & Co-founder", "c_suite"],
    ["Co-founder", "founder"],
    ["Director, Analytics", "director"],
    ["Senior Data Analyst", "senior"],
    ["Data Engineer", "entry"],
  ])("%s -> %s", (title, level) => expect(guessSeniority(title)).toBe(level));
});

describe("teamSizeFromForm", () => {
  it.each([["1-10", 6], ["201-1000", 601], ["1000+", 1000], ["", null], [undefined, null]])("%s -> %s", (answer, n) =>
    expect(teamSizeFromForm(answer)).toBe(n),
  );
});

describe("icp.yaml validation", () => {
  const shipped = readFileSync("icp.yaml", "utf8");

  it("rejects weights that don't add up to 100", () => {
    expect(() => parseConfig(shipped.replace("weight: 30", "weight: 35"))).toThrow(/add up to 105/);
  });

  it("rejects a signal that awards more than its weight", () => {
    expect(() => parseConfig(shipped.replace("series_d: 15", "series_d: 18"))).toThrow(/awards 18 points but its weight is only 15\s+→ at scoring\.funding$/m);
  });

  it("rejects a path cap that would raise a path", () => {
    expect(() => parseConfig(shipped.replace("max_path: okay", "max_path: great"))).toThrow(/max_path/);
  });

  it("rejects a misspelled path cap condition instead of silently ignoring it", () => {
    expect(() => parseConfig(shipped.replace("employees_below: 50", "employes_below: 50"))).toThrow(/employes_below/);
  });

  it("rejects thresholds in the wrong order", () => {
    expect(() => parseConfig(shipped.replace("okay: 40", "okay: 80"))).toThrow(/okay must be lower than great/);
  });
});
