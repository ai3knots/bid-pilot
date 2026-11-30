import { describe, expect, it } from "vitest";
import { fetchBidInfo, fetchProjectDetails, searchActiveProjects } from "../../src/infra/freelancer/projectsApi.js";
import { FlnError, type FreelancerReader } from "../../src/infra/freelancer/reader.js";
import { rawDetails, rawProject } from "../helpers/rawApi.js";

const readerReturning = (body: unknown, calls: { path: string; params: unknown }[] = []): FreelancerReader => ({
  get: (path, params) => {
    calls.push({ path, params });
    return Promise.resolve({ status: 200, body: body as never, rateLimit: { limit: null, remaining: 187, windows: [] }, ms: 1 });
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

describe("searchActiveProjects: paging, filters and nulls", () => {
  const listOf = (n: number, from = 1) => Array.from({ length: n }, (_, i) => rawProject({ id: 41_000_000 + from + i }));
  /** A reader that answers like the real call: `limit` and `offset` page the list, `total_count` says how many matched. */
  const paged = (all: unknown[], calls: { params: Record<string, unknown> }[] = [], total: number | null = all.length): FreelancerReader => ({
    get: (_path, params) => {
      const p = (params ?? {}) as Record<string, unknown>;
      calls.push({ params: p });
      const offset = typeof p["offset"] === "number" ? p["offset"] : 0;
      const limit = typeof p["limit"] === "number" ? p["limit"] : all.length;
      return Promise.resolve({ status: 200, body: { result: { ...(total === null ? {} : { total_count: total }), projects: all.slice(offset, offset + limit) } } as never, rateLimit: { limit: null, remaining: 150, windows: [] }, ms: 1 });
    },
  });

  it("reads one page by default and does not page when the page is not full", async () => {
    const calls: { params: Record<string, unknown> }[] = [];
    const res = await searchActiveProjects(paged(listOf(30), calls), { skillIds: [3], limit: 50 });
    expect(res).toMatchObject({ pages: 1, truncated: false, totalCount: 30 });
    expect(res.projects).toHaveLength(30);
    expect(calls).toHaveLength(1);
    expect("offset" in (calls[0]?.params ?? {})).toBe(false);
  });

  it("reads the next page when a page comes back full, and stops when Freelancer says that was everything", async () => {
    const calls: { params: Record<string, unknown> }[] = [];
    const res = await searchActiveProjects(paged(listOf(120), calls), { skillIds: [3], limit: 50, maxPages: 5 });
    expect(res.projects).toHaveLength(120);
    expect(res).toMatchObject({ pages: 3, truncated: false, totalCount: 120 });
    expect(calls.map((c) => c.params["offset"])).toEqual([undefined, 50, 100]);
  });

  it("does not ask for a page after the last one when the total is an exact multiple of the page size", async () => {
    const calls: { params: Record<string, unknown> }[] = [];
    const res = await searchActiveProjects(paged(listOf(100), calls), { skillIds: [3], limit: 50, maxPages: 5 });
    expect(res.pages).toBe(2);
    expect(calls).toHaveLength(2);
  });

  it("says so when the pages ran out while they were still full, so a missed project is never silent", async () => {
    const res = await searchActiveProjects(paged(listOf(500)), { skillIds: [3], limit: 50, maxPages: 3 });
    expect(res).toMatchObject({ pages: 3, truncated: true, totalCount: 500 });
    expect(res.projects).toHaveLength(150);
  });

  it("without a total, a full last page still counts as possibly truncated", async () => {
    const res = await searchActiveProjects(paged(listOf(500), [], null), { skillIds: [3], limit: 50, maxPages: 2 });
    expect(res).toMatchObject({ pages: 2, truncated: true, totalCount: null });
  });

  it("keeps each project once when pages overlap (Freelancer's order shifts between two calls)", async () => {
    let call = 0;
    const reader: FreelancerReader = {
      get: () => {
        const page = call++ === 0 ? listOf(3, 1) : listOf(3, 3); // the second page repeats project 3
        return Promise.resolve({ status: 200, body: { result: { projects: page } } as never, rateLimit: { limit: null, remaining: 1, windows: [] }, ms: 1 });
      },
    };
    const res = await searchActiveProjects(reader, { skillIds: [3], limit: 3, maxPages: 2 });
    expect(res.projects.map((p) => p.freelancerProjectId)).toEqual([41_000_001, 41_000_002, 41_000_003, 41_000_004, 41_000_005]);
  });

  it("asks only for recently updated projects when given a moment (from_time, in seconds), and for a single type when only one is wanted", async () => {
    const calls: { params: Record<string, unknown> }[] = [];
    await searchActiveProjects(paged([], calls), { skillIds: [3], limit: 50, updatedSince: new Date("2026-11-30T12:00:00Z"), projectTypes: ["fixed"] });
    expect(calls[0]?.params).toMatchObject({ from_time: Math.floor(Date.parse("2026-11-30T12:00:00Z") / 1000), project_types: ["fixed"] });
    calls.length = 0;
    await searchActiveProjects(paged([], calls), { skillIds: [3], limit: 50, projectTypes: ["fixed", "hourly"] });
    expect("project_types" in (calls[0]?.params ?? {})).toBe(false); // both types is no restriction
    expect("from_time" in (calls[0]?.params ?? {})).toBe(false);
  });

  it("leaves out a project Freelancer flags as deleted, and counts it", async () => {
    const res = await searchActiveProjects(paged([rawProject({ id: 41_000_001 }), { ...rawProject({ id: 41_000_002 }), deleted: true }]), { skillIds: [3], limit: 50 });
    expect(res.projects.map((p) => p.freelancerProjectId)).toEqual([41_000_001]);
    expect(res).toMatchObject({ deleted: 1, malformed: 0 });
  });

  it("accepts null where the docs allow it (jobs, description, budget, bid_stats, ...) instead of dropping the project as malformed", async () => {
    const nulls = { ...rawProject({ id: 41_000_001 }), description: null, jobs: null, bid_stats: null, upgrades: null, status: null, language: null, seo_url: null, local: null, hireme: null, is_seller_kyc_required: null, budget: null };
    const res = await searchActiveProjects(paged([nulls]), { skillIds: [3], limit: 50 });
    expect(res.malformed).toBe(0);
    expect(res.projects[0]).toMatchObject({ description: "", skills: [], bidCount: 0, bidAvg: null, upgrades: {}, status: null, language: null, seoUrl: null, isLocal: false, isHireMe: false, sellerKycRequired: false, budget: { min: null, max: null } });
  });

  it("still counts a project with no posting time as malformed (it cannot be aged), even when the field is null", async () => {
    const res = await searchActiveProjects(paged([{ ...rawProject({ id: 41_000_001 }), time_submitted: null, submitdate: null }]), { skillIds: [3], limit: 50 });
    expect(res).toMatchObject({ projects: [], malformed: 1 });
  });
});

describe("fetchProjectDetails: nulls", () => {
  it("accepts a null owner section, a null reputation and null flags", async () => {
    const body = { result: { projects: [{ id: 41_000_001, owner_info: { city: null, country: null, reputation: null, status: null }, upgrades: null }, { id: 41_000_002, owner_info: null }] } };
    const details = await fetchProjectDetails(readerReturning(body), [41_000_001, 41_000_002]);
    expect(details.get(41_000_001)?.client).toMatchObject({ country: null, paymentVerified: false, rating: { entireHistory: null } });
    expect(details.get(41_000_002)?.client).toBeNull();
  });
});
