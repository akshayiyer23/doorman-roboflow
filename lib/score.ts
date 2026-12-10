import { slug, type IcpConfig, type Scoring } from "./config";
import type { Enrichment } from "./enrich/types";
import type { Lead } from "./lead";

export type Path = "great" | "okay" | "bad";

export type SignalResult = {
  signal: keyof Scoring;
  points: number;
  max: number;
  // What the points were based on, so a human (or the eval) can see why.
  value: string | number | null;
  source: "apollo" | "form" | "none";
};

// The message bonus: which keyword earned it, and the points actually added
// (less than the configured bonus when the score was already near 100).
export type MessageBonus = { points: number; keyword: string | null };

export type ScoreResult = { score: number; breakdown: SignalResult[]; bonus: MessageBonus };

// Form answers like "51-200" or "1000+" -> a single number (midpoint).
export function teamSizeFromForm(answer: string | undefined): number | null {
  const numbers = answer?.match(/\d+/g)?.map(Number) ?? [];
  if (numbers.length === 0) return null;
  return Math.round(numbers.reduce((a, b) => a + b, 0) / numbers.length);
}

// Best guess at Apollo-style seniority from a job title, for leads Apollo
// didn't match. Order matters: "VP of Engineering" must not match "engineer".
const SENIORITY_PATTERNS: Array<[RegExp, string]> = [
  [/\b(ceo|cto|cfo|coo|cmo|cro|cdo|cio|cpo|chief)\b/, "c_suite"],
  [/\b(co-?founder|founder)\b/, "founder"],
  [/\b(vp|svp|evp|vice president)\b/, "vp"],
  [/\bhead\b/, "head"],
  [/\bdirector\b/, "director"],
  [/\bowner\b/, "owner"],
  [/\bpartner\b/, "partner"],
  [/\b(manager|lead|principal)\b/, "manager"],
  [/\b(senior|sr|staff)\b/, "senior"],
  [/\bintern\b/, "intern"],
];

export function guessSeniority(title: string): string {
  const t = title.toLowerCase();
  return SENIORITY_PATTERNS.find(([pattern]) => pattern.test(t))?.[1] ?? "entry";
}

function hasWord(text: string, word: string, plurals = false): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}${plurals ? "(?:s|es)?" : ""}\\b`, "i").test(text);
}

// The first bonus keyword the visitor's message mentions ("cameras" counts as "camera").
export function messageKeyword(message: string | undefined, keywords: string[]): string | null {
  return (message && keywords.find((k) => hasWord(message, k, true))) || null;
}

function companySize(s: Scoring["company_size"], lead: Pick<Lead, "team_size">, data: Enrichment): SignalResult {
  const fromApollo = data.company?.employees ?? null;
  const employees = fromApollo ?? teamSizeFromForm(lead.team_size);
  const source = fromApollo !== null ? "apollo" : employees !== null ? "form" : "none";
  if (employees === null) return { signal: "company_size", points: s.unknown, max: s.weight, value: null, source };
  const band = s.bands.find((b) => employees >= b.min && (b.max === null || employees <= b.max));
  return { signal: "company_size", points: band?.points ?? 0, max: s.weight, value: employees, source };
}

function industry(s: Scoring["industry"], data: Enrichment): SignalResult {
  const c = data.company;
  const haystack = c ? [c.industry, ...c.industries, ...c.keywords].filter((v): v is string => Boolean(v)).map((v) => v.toLowerCase()) : [];
  if (haystack.length === 0) return { signal: "industry", points: s.unknown, max: s.weight, value: null, source: "none" };
  const match = s.target.find((t) => haystack.includes(t));
  return { signal: "industry", points: match ? s.weight : s.other, max: s.weight, value: match ?? c?.industry ?? null, source: "apollo" };
}

function seniority(s: Scoring["seniority"], lead: Pick<Lead, "role">, data: Enrichment): SignalResult {
  const title = data.person.title ?? lead.role;
  const level = data.person.seniority ?? (title ? guessSeniority(title) : null);
  const source = data.person.seniority ? "apollo" : title ? (data.person.title ? "apollo" : "form") : "none";
  if (!level) return { signal: "seniority", points: s.unknown, max: s.weight, value: null, source };
  return { signal: "seniority", points: s.levels[slug(level)] ?? s.unknown, max: s.weight, value: level, source };
}

function role(s: Scoring["role"], lead: Pick<Lead, "role">, data: Enrichment): SignalResult {
  const title = data.person.title ?? lead.role ?? null;
  const source = data.person.title ? "apollo" : title ? "form" : "none";
  if (!title) return { signal: "role", points: s.unknown, max: s.weight, value: null, source };
  const match = s.keywords.some((k) => hasWord(title, k));
  return { signal: "role", points: match ? s.weight : s.other, max: s.weight, value: title, source };
}

function funding(s: Scoring["funding"], data: Enrichment, employees: number | null): SignalResult {
  const stage = data.company?.fundingStage ?? null;
  const mature = s.mature_company;
  if (mature && employees !== null && employees >= mature.employees_at_least && (!stage || mature.stages.includes(slug(stage)))) {
    return { signal: "funding", points: mature.points, max: s.weight, value: stage ?? "mature company, none reported", source: stage ? "apollo" : "none" };
  }
  if (!stage) return { signal: "funding", points: s.unknown, max: s.weight, value: null, source: "none" };
  return { signal: "funding", points: s.stages[slug(stage)] ?? s.other, max: s.weight, value: stage, source: "apollo" };
}

// Deterministic: the same lead + icp.yaml always gets the same score.
export function scoreLead(
  lead: Pick<Lead, "role" | "team_size" | "need">,
  data: Enrichment,
  scoring: Scoring,
  message?: IcpConfig["message"],
): ScoreResult {
  const size = companySize(scoring.company_size, lead, data);
  const breakdown = [
    size,
    industry(scoring.industry, data),
    seniority(scoring.seniority, lead, data),
    role(scoring.role, lead, data),
    funding(scoring.funding, data, typeof size.value === "number" ? size.value : null),
  ];
  const total = breakdown.reduce((sum, r) => sum + r.points, 0);
  const keyword = message ? messageKeyword(lead.need, message.bonus_keywords) : null;
  // The bonus can't push a score past 100.
  const bonus = { points: keyword && message ? Math.max(0, Math.min(message.bonus_points, 100 - total)) : 0, keyword };
  return { score: Math.max(0, Math.min(100, total + bonus.points)), breakdown, bonus };
}

export function pathForScore(score: number, thresholds: IcpConfig["thresholds"]): Path {
  if (score >= thresholds.great) return "great";
  if (score >= thresholds.okay) return "okay";
  return "bad";
}

const PATH_RANK: Record<Path, number> = { bad: 0, okay: 1, great: 2 };

export type PathDecision = {
  path: Path;
  // e.g. "non-software industry (medical devices)" when a path cap lowered the path; null otherwise.
  cappedBy: string | null;
};

type Cap = IcpConfig["path_caps"][number];
type Facts = { seniority: string | null; employees: number | null; industry: string | null };

// Does every condition in this cap hold for the lead? Returns the evidence
// (for the record) or null. Missing seniority/employee data never matches.
function capMatches(when: Cap["when"], f: Facts): string | null {
  const evidence: string[] = [];
  if (when.seniority) {
    if (!f.seniority || !when.seniority.includes(slug(f.seniority))) return null;
    evidence.push(f.seniority);
  }
  if (when.industry_in) {
    if (!f.industry || !when.industry_in.includes(f.industry)) return null;
    evidence.push(f.industry);
  }
  if (when.industry_not_in) {
    // An allow-list: a company with no known industry can't show it belongs.
    if (f.industry && when.industry_not_in.includes(f.industry)) return null;
    evidence.push(f.industry ?? "industry unknown");
  }
  if (when.employees_below !== undefined) {
    if (f.employees === null || !(f.employees < when.employees_below)) return null;
    evidence.push(`${f.employees} employees`);
  }
  if (when.employees_above !== undefined) {
    if (f.employees === null || !(f.employees > when.employees_above)) return null;
    evidence.push(`${f.employees} employees`);
  }
  return [...new Set(evidence)].join(", ");
}

// Score -> path, then the hard rules in icp.yaml `path_caps`. Caps only ever
// lower a path; when several match, the lowest one wins.
export function decidePath(
  result: ScoreResult,
  data: Pick<Enrichment, "company">,
  config: Pick<IcpConfig, "thresholds" | "path_caps">,
): PathDecision {
  let path = pathForScore(result.score, config.thresholds);
  let cappedBy: string | null = null;
  const seniority = result.breakdown.find((r) => r.signal === "seniority")?.value;
  const employees = result.breakdown.find((r) => r.signal === "company_size")?.value;
  const facts: Facts = {
    seniority: typeof seniority === "string" ? seniority : null,
    employees: typeof employees === "number" ? employees : null,
    // The PRIMARY industry only: secondary tags say what else a company touches, not what it is.
    industry: data.company?.industry?.trim().toLowerCase() || null,
  };

  for (const cap of config.path_caps) {
    if (PATH_RANK[cap.max_path] >= PATH_RANK[path]) continue; // can't lower it further
    const evidence = capMatches(cap.when, facts);
    if (evidence !== null) {
      path = cap.max_path;
      cappedBy = `${cap.name} (${evidence})`;
    }
  }
  return { path, cappedBy };
}
