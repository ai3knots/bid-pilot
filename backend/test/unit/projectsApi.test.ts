import { describe, expect, it } from "vitest";
import { fetchBidInfo, fetchProjectDetails, searchActiveProjects } from "../../src/infra/freelancer/projectsApi.js";
import { FlnError, type FreelancerReader } from "../../src/infra/freelancer/reader.js";
import { rawDetails, rawProject } from "../helpers/rawApi.js";

const readerReturning = (body: unknown, calls: { path: string; params: unknown }[] = []): FreelancerReader => ({
  get: (path, params) => {
    calls.push({ path, params });
    return Promise.resolve({ status: 200, body: body as never, rateLimit: { limit: null, remaining: 187 }, ms: 1 });
  },
});

describe("searchActiveProjects", () => {
  it("asks for the newest projects with the account skills and the full description", async () => {
    const calls: { path: string; params: unknown }[] = [];
    await searchActiveProjects(readerReturning({ result: { projects: [] } }, calls), { skillIds: [3, 9], limit: 50 });
    expect(calls[0]).toEqual({
      path: "/api/projects/0.1/projects/active/",
      params: { jobs: [3, 9], limit: 50, sort_field: "time_updated", job_details: true, full_description: true, compact: true },
    });
  });

  it("maps a real-shaped project to clean domain types", async () => {
    const { projects, malformed, rateLimitRemaining } = await searchActiveProjects(readerReturning({ result: { projects: [rawProject({ id: 40_833_409 })] } }), { skillIds: [3], limit: 50 });
    expect(malformed).toBe(0);
    expect(rateLimitRemaining).toBe(187);
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      freelancerProjectId: 40_833_409,
      type: "fixed",
      currency: { code: "USD", exchangeRate: 1 },
      budget: { min: 250, max: 750 },
      skills: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }],
      bidCount: 2,
      bidAvg: null,
      isLocal: false,
      isHireMe: false,
      sellerKycRequired: false,
      seoUrl: "category/slug",
      language: "en",
    });
    expect(projects[0]?.postedAt).toEqual(new Date(1_795_520_610 * 1000));
    expect(projects[0]?.upgrades["pf_only"]).toBe(false);
  });

  it("falls back to submitdate, and tolerates a missing budget top and missing optional fields", async () => {
    const raw = rawProject({ id: 7, time_submitted: undefined, submitdate: 1_795_520_000, budget: { minimum: 100 }, bid_stats: undefined, local: undefined, jobs: undefined });
    const { projects } = await searchActiveProjects(readerReturning({ result: { projects: [raw] } }), { skillIds: [3], limit: 50 });
    expect(projects[0]).toMatchObject({ postedAt: new Date(1_795_520_000 * 1000), budget: { min: 100, max: null }, bidCount: 0, isLocal: false, skills: [] });
  });

  it("skips malformed entries and counts them instead of failing the whole poll", async () => {
    const good = rawProject({ id: 1 });
    const noTime = rawProject({ id: 2, time_submitted: undefined });
    const notAnObject = "garbage";
    const noCurrency = { ...rawProject({ id: 3 }), currency: undefined };
    const r = await searchActiveProjects(readerReturning({ result: { projects: [good, noTime, notAnObject, noCurrency] } }), { skillIds: [3], limit: 50 });
    expect(r.projects.map((p) => p.freelancerProjectId)).toEqual([1]);
    expect(r.malformed).toBe(3);
  });

  it("accepts a list keyed by id, and rejects a body with no list at all", async () => {
    const keyed = await searchActiveProjects(readerReturning({ result: { projects: { "1": rawProject({ id: 1 }) } } }), { skillIds: [3], limit: 50 });
    expect(keyed.projects).toHaveLength(1);
    await expect(searchActiveProjects(readerReturning({ result: {} }), { skillIds: [3], limit: 50 })).rejects.toBeInstanceOf(FlnError);
    await expect(searchActiveProjects(readerReturning(null), { skillIds: [3], limit: 50 })).rejects.toBeInstanceOf(FlnError);
  });

  it("keeps only the fields BidPilot uses (no client names, no raw payload)", async () => {
    const raw = { ...rawProject({ id: 1 }), owner_name: "Secret Person", seo_url: "x/y", pool_ids: [1] };
    const { projects } = await searchActiveProjects(readerReturning({ result: { projects: [raw] } }), { skillIds: [3], limit: 50 });
    expect(JSON.stringify(projects)).not.toMatch(/Secret Person|pool_ids/);
    expect(projects[0]?.seoUrl).toBe("x/y"); // the link path is kept on purpose
  });

  it("normalises the link path and the language, and treats blanks as missing", async () => {
    const raw = (extra: Record<string, unknown>) => ({ ...rawProject({ id: 1 }), ...extra });
    const { projects } = await searchActiveProjects(readerReturning({ result: { projects: [raw({ seo_url: "/web/Title-Here/", language: " EN " }), { ...raw({ id: 2, seo_url: "  ", language: "" }), id: 2 }] } }), { skillIds: [3], limit: 50 });
    expect(projects[0]).toMatchObject({ seoUrl: "web/Title-Here", language: "en" });
    expect(projects[1]).toMatchObject({ seoUrl: null, language: null });
  });
});

describe("fetchProjectDetails", () => {
  it("batches ids into one call asking for owner info and the authoritative upgrade flags", async () => {
    const calls: { path: string; params: unknown }[] = [];
    await fetchProjectDetails(readerReturning({ result: { projects: [] } }, calls), [1, 2, 3]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ path: "/api/projects/0.1/projects/", params: { projects: [1, 2, 3], owner_info: true, upgrade_details: true, compact: true } });
  });

  it("makes no call for an empty batch", async () => {
    const calls: { path: string; params: unknown }[] = [];
    expect((await fetchProjectDetails(readerReturning({}, calls), [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("maps the client: country upper-cased, flags, ratings (0 means unrated), review counts", async () => {
    const body = {
      result: {
        projects: [
          rawDetails(10, {
            country: { code: "cn", name: "China" },
            rating: { entire: 0, y1: 4.567, m3: 0 },
            reviewCount: { entire: 0, y1: 2, m3: 0 },
            status: { payment_verified: true, email_verified: true, deposit_made: false, identity_verified: false },
          }),
        ],
      },
    };
    const d = (await fetchProjectDetails(readerReturning(body), [10])).get(10);
    expect(d?.client).toEqual({
      country: { code: "CN", name: "China" },
      city: "Somewhere",
      username: null,
      paymentVerified: true,
      emailVerified: true,
      depositMade: false,
      identityVerified: false,
      rating: { entireHistory: null, last12months: 4.57, last3months: null },
      reviewCount: { entireHistory: 0, last12months: 2, last3months: 0 },
    });
  });

  it("prefers employer_reputation review counts when both are present", async () => {
    const base = rawDetails(11, { rating: { entire: 5 }, reviewCount: { entire: 1 } }) as { owner_info: Record<string, unknown> };
    const body = {
      result: {
        projects: [
          {
            ...base,
            owner_info: {
              ...base.owner_info,
              employer_reputation: {
                entire_history: { overall: 4.2, review_count: 7 },
                last12months: { overall: 0, review_count: 0 },
                last3months: { overall: 0, review_count: 0 },
              },
            },
          },
        ],
      },
    };
    const d = (await fetchProjectDetails(readerReturning(body), [11])).get(11);
    expect(d?.client?.rating.entireHistory).toBe(4.2);
    expect(d?.client?.reviewCount.entireHistory).toBe(7);
  });

  it("reports pf_only from the details call, and a missing client section as null", async () => {
    const body = { result: { projects: [rawDetails(1, { upgrades: { pf_only: true, recruiter: true, NDA: false } }), { id: 2, upgrades: { pf_only: false } }] } };
    const out = await fetchProjectDetails(readerReturning(body), [1, 2]);
    expect(out.get(1)?.upgrades).toMatchObject({ pf_only: true, recruiter: true, NDA: false });
    expect(out.get(2)?.client).toBeNull();
  });

  it("keeps city and username for blacklist matching, but drops display names and category ratings", async () => {
    const base = rawDetails(1, {}) as { owner_info: Record<string, unknown> };
    const body = {
      result: {
        projects: [{ ...base, owner_info: { ...base.owner_info, city: "Guangzhou", username: "person", display_name: "Real Name", category_ratings: { php: 5 } } }],
      },
    };
    const out = await fetchProjectDetails(readerReturning(body), [1]);
    expect(out.get(1)?.client?.city).toBe("Guangzhou");
    expect(out.get(1)?.client?.username).toBe("person");
    expect(JSON.stringify([...out.values()])).not.toMatch(/Real Name|category_ratings/);
  });

  it("reports no city when the details call has none", async () => {
    const base = rawDetails(1, {}) as { owner_info: Record<string, unknown> };
    const body = { result: { projects: [{ ...base, owner_info: { ...base.owner_info, city: null } }] } };
    expect((await fetchProjectDetails(readerReturning(body), [1])).get(1)?.client?.city).toBeNull();
  });

  it("reads live Freelancer `reviews` counts and returns null when unrated clients omit them", async () => {
    const base = rawDetails(1, {}) as { owner_info: Record<string, unknown> };
    const rated = {
      ...base,
      id: 40_835_577,
      owner_info: {
        ...base.owner_info,
        reputation: {
          entire_history: { overall: 5, reviews: 7, complete: 7 },
          last12months: { overall: 0, reviews: 0 },
          last3months: { overall: 0, reviews: 0 },
        },
      },
    };
    const unrated = {
      ...base,
      id: 40_835_262,
      owner_info: {
        ...base.owner_info,
        reputation: {
          entire_history: { overall: 0 },
          last12months: { overall: 0 },
          last3months: { overall: 0 },
        },
      },
    };
    const out = await fetchProjectDetails(readerReturning({ result: { projects: [rated, unrated] } }), [40_835_577, 40_835_262]);
    expect(out.get(40_835_577)?.client?.reviewCount.entireHistory).toBe(7);
    expect(out.get(40_835_262)?.client?.reviewCount.entireHistory).toBeNull();
  });
});

describe("fetchBidInfo", () => {
  it("returns the allowed range and the suggested bid, in the project's currency", async () => {
    const calls: { path: string; params: unknown }[] = [];
    const body = { result: { minimum_bid: 1500, maximum_bid: 12_500, default_bid: { amount: 7000, period: 3 } } };
    expect(await fetchBidInfo(readerReturning(body, calls), 40_833_409)).toEqual({ minimum: 1500, maximum: 12_500, defaultAmount: 7000, defaultPeriodDays: 3 });
    expect(calls[0]?.path).toBe("/api/projects/0.1/projects/40833409/bidinfo/");
  });

  it("copes with no suggested bid, and refuses a response without a range", async () => {
    expect(await fetchBidInfo(readerReturning({ result: { minimum_bid: 10, maximum_bid: 20 } }), 1)).toMatchObject({ defaultAmount: null, defaultPeriodDays: null });
    await expect(fetchBidInfo(readerReturning({ result: { minimum_bid: 10 } }), 1)).rejects.toBeInstanceOf(FlnError);
  });
});
