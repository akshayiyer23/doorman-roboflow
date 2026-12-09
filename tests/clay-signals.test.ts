import { afterEach, describe, expect, it, vi } from "vitest";
import { sendSlackAlert } from "@/lib/actions/slack";
import {
  buildDigest, EXPORT_HEADER, exportFileName, isTestDomain, matchByEmail, parseRanked, selectForExport, splitName, toExportRows, topForDigest,
  type LeadRow,
} from "@/lib/clay-signals";
import { csvRecords, parseCsv, toCsv } from "@/lib/csv";
import type { Enrichment } from "@/lib/enrich/types";

const NOW = new Date("2026-12-06T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const lead = (o: Partial<LeadRow>): LeadRow => ({
  id: "L", name: "Ada Example", email: "ada@acme.example", company: "Acme", role: "Head of Data",
  path: "okay", score: 61, is_eval: false, decided_at: daysAgo(1), ...o,
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("export filtering", () => {
  const leads = [
    lead({ id: "recent", email: "recent@acme.example", decided_at: daysAgo(2) }),
    lead({ id: "old", email: "old@acme.example", decided_at: daysAgo(9) }),
    lead({ id: "great", email: "great@acme.example", path: "great" }),
    lead({ id: "bad", email: "bad@acme.example", path: "bad" }),
    lead({ id: "eval", email: "eval@acme.example", is_eval: true }),
    lead({ id: "sample", email: "sam@samples.doorman.example" }),
    lead({ id: "undecided", email: "u@acme.example", decided_at: null }),
    lead({ id: "future", email: "f@acme.example", decided_at: new Date(NOW.getTime() + 60_000).toISOString() }),
  ];
  // These fixtures live on .example, so the window/eval tests opt in to test domains.
  const ids = (o: { days: number; includeEval: boolean }, rows = leads) =>
    selectForExport(rows, { now: NOW, includeTestDomains: true, ...o }).leads.map((l) => l.id).sort();

  it("keeps okay leads decided in the window, minus eval, sample, undecided, and future rows", () => {
    expect(ids({ days: 7, includeEval: false })).toEqual(["recent"]);
  });

  it("--include-eval adds eval leads back; sample leads never come back", () => {
    expect(ids({ days: 7, includeEval: true })).toEqual(["eval", "recent"]);
  });

  it("--days widens the window", () => {
    expect(ids({ days: 10, includeEval: false })).toEqual(["old", "recent"]);
  });

  it("skips reserved test domains by default and counts them; --include-test-domains keeps them", () => {
    const mixed = [
      lead({ id: "real", email: "ana@northwind.com" }),
      lead({ id: "dotexample", email: "x@retailco.example" }),
      lead({ id: "examplecom", email: "x@example.com" }),
      lead({ id: "sub", email: "x@mail.example.com" }),
      lead({ id: "dottest", email: "x@shop.test" }),
      lead({ id: "invalid", email: "x@nowhere.invalid" }),
    ];
    const def = selectForExport(mixed, { now: NOW, days: 7, includeEval: false });
    expect(def.leads.map((l) => l.id)).toEqual(["real"]);
    expect(def.testDomains).toBe(5);
    const all = selectForExport(mixed, { now: NOW, days: 7, includeEval: false, includeTestDomains: true });
    expect(all.leads).toHaveLength(6);
    expect(all.testDomains).toBe(0);
  });

  it("a sample lead stays out even with --include-test-domains", () => {
    expect(ids({ days: 7, includeEval: true }, [lead({ id: "sample", email: "dana@samples.doorman.example" })])).toEqual([]);
  });

  it("recognizes only reserved domains as test domains", () => {
    for (const e of ["a@b.example", "a@example.com", "a@example.org", "a@x.example.net", "a@b.test", "a@b.invalid", " A@B.EXAMPLE "]) {
      expect(isTestDomain(e), e).toBe(true);
    }
    for (const e of ["a@example.co", "a@myexample.com", "a@test.com", "a@examples.io", "a@invalid.org", "a@contest.ai"]) {
      expect(isTestDomain(e), e).toBe(false);
    }
  });

  it("one row per person: the most recent decision wins, emails compared case-insensitively, duplicates counted", () => {
    const rows = [
      lead({ id: "first", email: "Ada@Northwind.com", decided_at: daysAgo(5) }),
      lead({ id: "second", email: "ada@northwind.com", decided_at: daysAgo(1) }),
      lead({ id: "third", email: " ADA@northwind.com ", decided_at: daysAgo(3) }),
      lead({ id: "other", email: "bo@northwind.com", decided_at: daysAgo(2) }),
    ];
    const sel = selectForExport(rows, { now: NOW, days: 7, includeEval: false });
    expect(sel.leads.map((l) => l.id)).toEqual(["second", "other"]);
    expect(sel.duplicates).toBe(2);
  });

  it("duplicates are counted only among rows that pass the other filters", () => {
    const rows = [
      lead({ id: "a", email: "ada@northwind.com", decided_at: daysAgo(1) }),
      lead({ id: "old", email: "ada@northwind.com", decided_at: daysAgo(30) }),
      lead({ id: "great", email: "ada@northwind.com", path: "great" }),
    ];
    expect(selectForExport(rows, { now: NOW, days: 7, includeEval: false })).toMatchObject({ duplicates: 0, testDomains: 0 });
  });

  it("shapes rows for Clay, preferring enrichment over the form", () => {
    const e: Enrichment = {
      personFound: true, person: { title: "VP of Data", seniority: "vp", departments: [] },
      company: { name: "Acme Inc.", domain: "acme.com", employees: 300, industry: null, industries: [], keywords: [], fundingStage: null, totalFundingUsd: null, foundedYear: null, annualRevenueUsd: null },
    };
    const [enriched, formOnly] = toExportRows(
      [lead({ name: "Ada  Mae Example", email: "ADA@acme.example" }), lead({ email: "bo@beta.example", name: "Bo", role: null, score: null })],
      new Map([["ada@acme.example", e]]),
    );
    expect(enriched).toEqual({
      first_name: "Ada", last_name: "Mae Example", work_email: "ada@acme.example", company: "Acme Inc.", domain: "acme.com",
      title: "VP of Data", doorman_score: 61, decided_at: daysAgo(1),
    });
    expect(formOnly).toMatchObject({ first_name: "Bo", last_name: "", company: "Acme", domain: "beta.example", title: "", doorman_score: "" });
  });

  it("names the file by date, with the exact columns asked for", () => {
    expect(exportFileName(NOW)).toBe("okay-leads-2026-12-06.csv");
    expect(EXPORT_HEADER).toEqual(["first_name", "last_name", "work_email", "company", "domain", "title", "doorman_score", "decided_at"]);
    expect(splitName("  Ada  ")).toEqual({ first: "Ada", last: "" });
  });
});

describe("CSV writer", () => {
  it("round-trips commas, quotes, and line breaks", () => {
    const text = toCsv(["a", "b"], [{ a: 'Acme, "Inc"', b: "line1\nline2" }]);
    expect(parseCsv(text)).toEqual([["a", "b"], ['Acme, "Inc"', "line1\nline2"]]);
  });

  it("defuses spreadsheet formulas in visitor-typed text", () => {
    expect(toCsv(["x"], [{ x: "=HYPERLINK(\"http://evil\")" }])).toContain("'=HYPERLINK");
    expect(toCsv(["x"], [{ x: "+1 555" }, { x: "@sum" }, { x: "-5" }])).toBe("x\n'+1 555\n'@sum\n'-5\n");
  });

  it("normalizes headers when reading (Clay's 'Work Email' → work_email)", () => {
    expect(csvRecords("﻿Work Email,Signal Score\nA@B.CO, 80 \n")).toEqual([{ work_email: "A@B.CO", signal_score: "80" }]);
  });
});

describe("import matching", () => {
  const records = csvRecords(
    [
      "Work Email,Signal Score,Signal Reasons",
      "ADA@acme.example,82,Raised Series B in March; hiring 3 data roles",
      "bo@beta.example,40,",
      "nobody@unknown.example,90,No such lead",
      "ada@acme.example,70,duplicate with a lower score",
      ",55,missing email",
      "cy@gamma.example,high,not a number",
      "di@delta.example,140,out of range",
    ].join("\n"),
  );

  it("reads scores and reasons, and reports bad rows by CSV line instead of guessing", () => {
    const { rows, problems } = parseRanked(records);
    expect(rows.map((r) => [r.line, r.email, r.score])).toEqual([
      [2, "ada@acme.example", 82], [3, "bo@beta.example", 40], [4, "nobody@unknown.example", 90], [5, "ada@acme.example", 70],
    ]);
    expect(problems).toEqual([
      { line: 6, problem: "no valid email" },
      { line: 7, problem: 'signal score "high" is not a number from 0 to 100' },
      { line: 8, problem: 'signal score "140" is not a number from 0 to 100' },
    ]);
  });

  it("matches by email to every lead row for that person; unknown emails are listed, not dropped", () => {
    const { rows } = parseRanked(records);
    const { matched, unmatched } = matchByEmail(rows, [
      { id: "L1", email: "ada@acme.example" }, { id: "L2", email: "Ada@Acme.example" }, { id: "L3", email: "bo@beta.example" },
    ]);
    expect(matched.map((m) => [m.row.email, m.row.score, m.leadIds])).toEqual([
      ["ada@acme.example", 82, ["L1", "L2"]], // duplicate CSV row: the higher score wins
      ["bo@beta.example", 40, ["L3"]],
    ]);
    expect(matched[0].row.reasons).toBe("Raised Series B in March; hiring 3 data roles");
    expect(unmatched.map((u) => [u.line, u.email])).toEqual([[4, "nobody@unknown.example"]]);
  });

  it("refuses a CSV without the needed columns, and says what it found", () => {
    expect(() => parseRanked(csvRecords("name,company\nAda,Acme\n"))).toThrow(/work_email.*signal_score.*Found: name, company/);
  });

  it("accepts plain 'email' / 'score' headers and a missing reasons column", () => {
    const { rows } = parseRanked(csvRecords("email,score\nada@acme.example,77\n"));
    expect(rows).toEqual([{ line: 2, email: "ada@acme.example", score: 77, reasons: "" }]);
  });
});

describe("weekly digest", () => {
  const d = (name: string, email: string, score: number, reasons: string | null = "reason") =>
    ({ name, email, company: `${name} Co`, title: "Head of Data", signal_score: score, signal_reasons: reasons });

  it("picks the top 5, one entry per person, highest first", () => {
    const top = topForDigest([d("A", "a@x.co", 50), d("B", "b@x.co", 90), d("A again", "A@x.co", 70), d("C", "c@x.co", 10),
      d("D", "d@x.co", 60), d("E", "e@x.co", 80), d("F", "f@x.co", 20)]);
    expect(top.map((t) => [t.email, t.signal_score])).toEqual([["b@x.co", 90], ["e@x.co", 80], ["A@x.co", 70], ["d@x.co", 60], ["f@x.co", 20]]);
  });

  it("formats each lead with its reasons and escapes Slack control characters", () => {
    const msg = buildDigest(topForDigest([d("<!channel> Eve", "eve@x.co", 88, "Raised <https://evil|Series B> & hiring"), d("Bo", "bo@x.co", 40, null)]))!;
    expect(msg.text).toBe("Top 2 okay leads to work this week");
    const body = JSON.stringify(msg.blocks);
    expect(body).toContain("*1. &lt;!channel&gt; Eve*, Head of Data at &lt;!channel&gt; Eve Co · signal 88/100");
    expect(body).toContain("_Raised &lt;https://evil|Series B&gt; &amp; hiring_");
    expect(body).toContain("_no reasons recorded_");
    expect(body).not.toContain("<!channel>");
  });

  it("reads naturally with a single lead", () => {
    expect(buildDigest([d("Bo", "bo@x.co", 40)])!.text).toBe("Top okay lead to work this week");
  });

  it("returns nothing to post when no leads are scored", () => {
    expect(buildDigest([])).toBeNull();
  });

  it("DOORMAN_SLACK_MUTE=1 stops every Slack post", async () => {
    vi.stubEnv("SLACK_WEBHOOK_URL", "https://hooks.slack.example/secret");
    vi.stubEnv("DOORMAN_SLACK_MUTE", "1");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await sendSlackAlert({ text: "x" })).toBe("skipped_muted");
    expect(fetch).not.toHaveBeenCalled();
  });
});
