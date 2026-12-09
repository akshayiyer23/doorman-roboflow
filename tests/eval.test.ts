import { describe, expect, it } from "vitest";
import { computeMetrics, parseCsv, percentile, renderResults } from "../scripts/eval";

const r = (label: string, predicted: string | null, extra: Record<string, unknown> = {}) => ({
  row: 2, domain: "acme-secret.example", label, predicted, correct: label === predicted, clientMs: 1000,
  enrichmentSource: "apollo", credits: 1, costUsd: 0.025, reason: "Jane Doe, VP at SecretCo", ...extra,
}) as never;

describe("parseCsv", () => {
  it("handles quotes, commas inside quotes, escaped quotes, CRLF, and blank lines", () => {
    const csv = 'name,need,label\r\n"Doe, Jane","Wants ""one"" dashboard, fast",great\r\n\r\nBob,,bad\n';
    expect(parseCsv(csv)).toEqual([["name", "need", "label"], ["Doe, Jane", 'Wants "one" dashboard, fast', "great"], ["Bob", "", "bad"]]);
  });
});

describe("percentile", () => {
  it("uses nearest-rank", () => {
    const xs = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
    expect(percentile(xs, 50)).toBe(1000);
    expect(percentile(xs, 95)).toBe(1900);
    expect(percentile([], 50)).toBeNaN();
  });
});

describe("computeMetrics", () => {
  const results = [
    r("great", "great"), r("great", "okay", { cappedBy: "seniority:entry" }), r("okay", "okay", { enrichmentSource: "cache", credits: 0, costUsd: 0 }),
    r("bad", "bad", { enrichmentSource: "skipped", credits: 0, costUsd: 0 }), r("bad", null, { error: "boom" }),
  ];
  const m = computeMetrics(results);

  it("scores accuracy and fills the confusion matrix, including errors", () => {
    expect(m).toMatchObject({ n: 5, correct: 3, errors: 1 });
    expect(m.accuracy).toBeCloseTo(0.6);
    expect(m.confusion.great).toMatchObject({ great: 1, okay: 1, bad: 0 });
    expect(m.confusion.bad).toMatchObject({ bad: 1, error: 1 });
    expect(m.recall.great).toEqual({ correct: 1, total: 2 });
  });

  it("labels a run that mixes real lookups and cache hits", () => {
    expect(m.runType).toBe("mixed");
    expect(computeMetrics([r("great", "great")]).runType).toBe("cold");
    expect(computeMetrics([r("great", "great", { enrichmentSource: "cache" })]).runType).toBe("cached rerun");
  });
});

describe("renderResults", () => {
  const run = (sha: string) => ({ startedAt: "2026-12-06T00:00:00Z", base: "x", mode: "apollo", file: "f", icpYamlSha: sha,
    results: [r("great", "great"), r("great", "okay", { cappedBy: "seniority:entry", score: 78 })] });

  it("never includes who the leads are", () => {
    const md = renderResults([run("a")]);
    expect(md).not.toMatch(/acme-secret|Jane|SecretCo/);
    expect(md).toContain("great → okay: path cap: seniority:entry (1)");
    expect(md).toContain("not measured: needs a Clay plan with Webhook + HTTP API");
  });

  it("adds a before/after column only when icp.yaml changed between runs", () => {
    expect(renderResults([run("a"), run("a")])).not.toContain("after tuning");
    const tuned = renderResults([run("a"), run("b")]);
    expect(tuned).toContain("Apollo mode (first run, before tuning)");
    expect(tuned).toContain("optimistic");
  });
});

describe("report formatting", () => {
  it("shows sub-cent costs instead of rounding them to $0.0000", () => {
    const m = renderResults([{ startedAt: "t", base: "x", mode: "apollo", file: "f", icpYamlSha: "a",
      results: [r("great", "great", { costUsd: 0.02506 }), r("great", "great", { costUsd: 0.02502 })] }]);
    // 1 credit per lead at $0.025 is Apollo spend; only the remainder is Claude.
    expect(m).toContain("| Apollo credits per lead | 1.00 |");
    expect(m).toContain("| Claude cost per lead | $0.000040 |");
    expect(m).not.toMatch(/\| Cost per lead/);
  });

  it("only claims real Apollo lookups when the first run was cold", () => {
    const cached = renderResults([{ startedAt: "t", base: "x", mode: "apollo", file: "f", icpYamlSha: "a",
      results: [r("great", "great", { enrichmentSource: "cache" })] }]);
    expect(cached).not.toContain("paid for real Apollo lookups");
    expect(cached).toContain('"cached rerun"');
  });
});

describe("decisionRulesSha", async () => {
  const { readFileSync } = await import("node:fs");
  const { decisionRulesSha } = await import("../scripts/eval");
  const shipped = readFileSync("icp.yaml", "utf8");

  it("ignores the daily limit and pricing (not tuning)", () => {
    const raised = shipped.replace("max_enrichments_per_day: 20", "max_enrichments_per_day: 40").replace("apollo_credit_usd: 0.025", "apollo_credit_usd: 0.03");
    expect(raised).not.toBe(shipped);
    expect(decisionRulesSha(raised)).toBe(decisionRulesSha(shipped));
  });

  it("changes when a decision rule changes (tuning)", () => {
    expect(decisionRulesSha(shipped.replace("great: 80", "great: 85"))).not.toBe(decisionRulesSha(shipped));
  });
});

describe("cached rerun vs cold baseline", () => {
  it("marks the rerun's speed and cost as cached, not as a tuning win", () => {
    const cold = { startedAt: "1", base: "x", mode: "apollo", file: "f", icpYamlSha: "a", results: [r("great", "great")] };
    const rerun = { ...cold, startedAt: "2", icpYamlSha: "b", results: [r("great", "great", { enrichmentSource: "cache", credits: 0, costUsd: 0.00005, clientMs: 500 })] };
    const md = renderResults([cold, rerun]);
    expect(md).toMatch(/\| p50 submit → decision \| 1\.0s \| 0\.5s † \|/);
    expect(md).toMatch(/\| Accuracy vs\. hand labels \| 100% \(1\/1\) \| 100% \(1\/1\) \|/); // accuracy isn't flagged
    expect(md).toContain("† Cached rerun");
  });
});

describe("holdout section", () => {
  const base = { base: "x", mode: "apollo", icpYamlSha: "tuned", file: "t" };
  const baseline = { ...base, startedAt: "1", icpYamlSha: "orig", results: [r("great", "great"), r("okay", "great")] };
  const tuned = { ...base, startedAt: "2", results: [r("great", "great"), r("okay", "okay", { enrichmentSource: "cache" })] };
  const hold = (startedAt: string, sha = "tuned") => ({ ...base, startedAt, file: "h", set: "holdout" as const, icpYamlSha: sha,
    results: [r("great", "great"), r("bad", "okay", { score: 52 })] });

  it("sits next to the baseline and tuned numbers, without who the leads are", () => {
    const md = renderResults([baseline, tuned], [hold("3")]);
    expect(md).toContain("## Holdout: 2 leads the rules were never tuned on");
    expect(md).toMatch(/\| Accuracy \| 50% \(1\/2\) \| 100% \(2\/2\) \| \*\*50% \(1\/2\)\*\* \|/);
    expect(md).toContain("same rules as the tuned column");
    expect(md).toContain("bad → okay: score 52 (1)");
    expect(md).not.toMatch(/acme-secret|Jane|SecretCo/);
  });

  it("only counts the first holdout run, and flags reruns and changed rules", () => {
    const md = renderResults([baseline, tuned], [hold("3", "changed"), hold("4")]);
    expect(md).toContain("only the first run is shown");
    expect(md).toContain("rules differ from the tuned column");
  });

  it("leaves results.md unchanged when there is no holdout", () => {
    expect(renderResults([baseline, tuned])).not.toContain("Holdout");
  });
});
