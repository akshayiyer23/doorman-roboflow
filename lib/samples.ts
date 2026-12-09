import type { Enrichment } from "./enrich/types";

// "Try a sample lead" on the demo page. Fake people at a reserved .example
// domain, with their enrichment built in: a sample click never calls Apollo
// (0 credits, and no cache to expire), and never pings Slack or drafts emails.
// They still go through real scoring, the real path caps, and a real reason.
export const SAMPLE_DOMAIN = "samples.doorman.example";

type Sample = {
  expect: "great" | "okay" | "bad";
  // What the sample types into the demo's 4 fields. embed.js sends `message`
  // as the lead's `need`; the phone stays on the page.
  form: { name: string; email: string; phone: string; message: string };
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
      name: "Dana Sample", email: `dana@${SAMPLE_DOMAIN}`, phone: "+1 555 0100",
      message: "We want to detect defects on railcar wheels from our yard cameras.",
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
      name: "Sam Sample", email: `sam@${SAMPLE_DOMAIN}`, phone: "+1 555 0101",
      message: "Exploring vision for our robot arms, early stage.",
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
      name: "Jordan Sample", email: `jordan@${SAMPLE_DOMAIN}`, phone: "+1 555 0102",
      message: "Student working on a class project.",
    },
    enrichment: null,
  },
];

const findSample = (email: string) => SAMPLE_LEADS.find((s) => s.form.email === email.trim().toLowerCase());

export function sampleEnrichment(email: string): Enrichment | null {
  return findSample(email)?.enrichment ?? null;
}

// Any of the samples, including the personal-email one.
export function isSampleLead(email: string): boolean {
  return Boolean(findSample(email));
}

// The personal-email sample: treated like a Gmail address (bad fit, no lookup).
export function isPersonalSample(email: string): boolean {
  return findSample(email)?.enrichment === null;
}
