import type { Enrichment } from "./enrich/types";

// "Try a sample lead" on the demo page. Fake people at a reserved .example
// domain, with their enrichment built in: a sample click never calls Apollo
// (0 credits, and no cache to expire), and never pings Slack or drafts emails.
// They still go through real scoring, the real path caps, and a real reason.
export const SAMPLE_DOMAIN = "samples.doorman.example";

type Sample = {
  expect: "great" | "okay" | "bad";
  form: { name: string; email: string; company: string; role: string; team_size: string; need: string };
  // null: the sample stands in for a personal (Gmail-style) email, so it takes
  // the personal-email path and is never enriched or scored.
  enrichment: Enrichment | null;
};

const company = (name: string, employees: number, industry: string, fundingStage: string | null): Enrichment["company"] => ({
  name, domain: null, employees, industry, industries: [industry], keywords: [], fundingStage,
  totalFundingUsd: null, foundedYear: null, annualRevenueUsd: null,
});

export const SAMPLE_LEADS: Sample[] = [
  {
    expect: "great",
    form: {
      name: "Dana Sample", email: `dana@${SAMPLE_DOMAIN}`, company: "Northline Rail", role: "Senior Computer Vision Engineer",
      team_size: "10000+", need: "Automating wheel and track defect inspection across our rail yards.",
    },
    enrichment: {
      personFound: true,
      person: { title: "Senior Computer Vision Engineer", seniority: "senior", departments: ["engineering"] },
      company: company("Northline Rail", 12000, "transportation/trucking/railroad", "IPO"),
    },
  },
  {
    expect: "okay",
    form: {
      name: "Sam Sample", email: `sam@${SAMPLE_DOMAIN}`, company: "Gripwise Robotics", role: "ML Engineer", team_size: "51-200",
      need: "Better object detection for our pick-and-place arms.",
    },
    enrichment: {
      personFound: true,
      person: { title: "ML Engineer", seniority: "entry", departments: ["engineering"] },
      company: company("Gripwise Robotics", 150, "robotics", "Series B"),
    },
  },
  {
    expect: "bad",
    form: {
      name: "Jordan Sample", email: `jordan@${SAMPLE_DOMAIN}`, company: "Student", role: "Student", team_size: "1-10",
      need: "Student working on a class project.",
    },
    enrichment: null,
  },
];

const findSample = (email: string) => SAMPLE_LEADS.find((s) => s.form.email === email.trim().toLowerCase());

export function sampleEnrichment(email: string): Enrichment | null {
  return findSample(email)?.enrichment ?? null;
}

// The personal-email sample: treated like a Gmail address (bad fit, no lookup).
export function isPersonalSample(email: string): boolean {
  return findSample(email)?.enrichment === null;
}
