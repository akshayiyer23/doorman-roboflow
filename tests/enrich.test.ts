import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "@/lib/config";
import { isPersonalEmail } from "@/lib/email";
import { ApolloError, enrichWithApollo } from "@/lib/enrich/apollo";

const FAKE_KEY = "test-key-should-never-appear-in-errors";
const lead = { email: "ada@acme-example.com", name: "Ada Example", company: "Acme" };

const acmeOrg = {
  name: "Acme", primary_domain: "acme-example.com", estimated_num_employees: 120, industry: "computer software",
  industries: ["computer software"], keywords: ["analytics"], latest_funding_stage: "Series A", total_funding: 12_000_000,
};
const matchedPerson = { match_confidence: "high", title: "VP Data", seniority: "vp", departments: ["data"], organization: acmeOrg };
// What Apollo really returns on a miss: a placeholder person, never null.
const unmatchedPerson = { match_confidence: "none", title: null, seniority: null, departments: [], organization: null };

type Responder = () => Promise<Response>;

function mockFetch(...responses: Array<object | Responder>) {
  const fn = vi.fn();
  for (const r of responses) {
    fn.mockImplementationOnce(typeof r === "function" ? (r as Responder) : async () => Response.json(r));
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => vi.stubEnv("APOLLO_API_KEY", FAKE_KEY));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("icp.yaml", () => {
  it("parses the shipped config", () => {
    const config = parseConfig(readFileSync("icp.yaml", "utf8"));
    expect(config.limits.apollo_timeout_ms).toBe(3000);
    expect(config.limits.max_enrichments_per_day).toBe(20);
  });

  it("names the broken key when the config is wrong", () => {
    expect(() => parseConfig("enrichment: hubspot\n")).toThrow(/enrichment/);
  });
});

describe("isPersonalEmail", () => {
  it("matches the domain exactly, case-insensitively", () => {
    expect(isPersonalEmail("someone@GMAIL.com", ["gmail.com"])).toBe(true);
    expect(isPersonalEmail("someone@gmail.company.com", ["gmail.com"])).toBe(false);
  });

  it('treats an entry starting with "." as a suffix: ".edu" covers every school', () => {
    expect(isPersonalEmail("student@stanford.edu", [".edu"])).toBe(true);
    expect(isPersonalEmail("x@cs.MIT.edu", [".edu"])).toBe(true);
    expect(isPersonalEmail("x@edu.com", [".edu"])).toBe(false);
    expect(isPersonalEmail("x@schedu", [".edu"])).toBe(false);
  });

  it("ships with .edu in the personal list", () => {
    const config = parseConfig(readFileSync("icp.yaml", "utf8"));
    expect(isPersonalEmail("jordan@university.edu", config.personal_email_domains)).toBe(true);
  });
});

describe("enrichWithApollo", () => {
  it("uses the matched person's company and skips the second call", async () => {
    const fetch = mockFetch({ person: matchedPerson });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.credits).toBe(1);
    expect(result.data).toMatchObject({ personFound: true, person: { seniority: "vp" }, company: { employees: 120 } });
  });

  it("falls back to company lookup when the person isn't found", async () => {
    const fetch = mockFetch({ person: unmatchedPerson }, { organization: acmeOrg });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[1][0])).toContain("/organizations/enrich?domain=acme-example.com");
    expect(result.data).toMatchObject({ personFound: false, person: { title: null }, company: { name: "Acme" } });
  });

  it("ignores a company Apollo attached for a different domain", async () => {
    mockFetch({ person: { ...unmatchedPerson, organization: { ...acmeOrg, primary_domain: "other.com" } } }, { organization: null });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(result.data).toBeNull();
  });

  it("gives up at the deadline with a timeout error", async () => {
    mockFetch(() => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("t"), { name: "TimeoutError" })), 50)));
    const err = await enrichWithApollo(lead, "acme-example.com", 50).catch((e) => e);
    expect(err).toBeInstanceOf(ApolloError);
    expect(err.kind).toBe("timeout");
  });

  it("passes the remaining time budget to fetch as an abort signal", async () => {
    const fetch = mockFetch({ person: matchedPerson });
    await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("never makes a second call for a matched person (max 1 credit per lead)", async () => {
    const fetch = mockFetch({ person: { ...matchedPerson, organization: null } });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.credits).toBe(1);
    expect(result.data).toMatchObject({ personFound: true, company: null });
  });

  it("trusts a matched person's company even on a different domain", async () => {
    mockFetch({ person: { ...matchedPerson, organization: { ...acmeOrg, primary_domain: "acme.io" } } });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(result.data?.company?.domain).toBe("acme.io");
  });

  it("uses the free company Apollo attached to a miss when the domain matches", async () => {
    const fetch = mockFetch({ person: { ...unmatchedPerson, organization: acmeOrg } });
    const result = await enrichWithApollo(lead, "acme-example.com", 3000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.credits).toBe(0);
    expect(result.data).toMatchObject({ personFound: false, company: { name: "Acme" } });
  });

  it("explains HTTP errors without leaking the API key", async () => {
    mockFetch(async () => new Response("", { status: 401 }));
    const err = await enrichWithApollo(lead, "acme-example.com", 3000).catch((e) => e);
    expect(err.message).toMatch(/401 \(API key rejected\)/);
    expect(err.message).not.toContain(FAKE_KEY);
  });
});
