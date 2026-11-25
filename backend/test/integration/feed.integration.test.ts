import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
const match = (opts?: Parameters<World["match"]>[0]) => w.match(opts);

interface FeedEntry {
  freelancerProjectId: number;
  link: string | null;
  seoUrl: string | null;
  language: string | null;
  type: string;
  listing: Record<string, boolean>;
  client: { country: string; countryName: string; city: string; paymentVerified: boolean } | null;
  myBid: { bidId: number; status: string; source: string } | null;
  suggested: { amount: number; currency: string; periodDays: number } | null;
  aiEligible: boolean | null;
  decision: string;
}
const feed = async (query = ""): Promise<FeedEntry[]> => {
  const res = await w.api.get(`/api/v1/accounts/${w.accountId}/projects${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as FeedEntry[];
};
const ids = (list: FeedEntry[]) => list.map((e) => e.freelancerProjectId);

beforeAll(async () => {
  w = await startWorld({}, 44_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("what a feed entry carries", () => {
  it("has the project's link, language and listing flags and the client's country name and city", async () => {
    const m = await match({ project: { upgrades: { featured: true, urgent: false } }, details: { upgrades: { pf_only: true, recruiter: true, featured: true } } });
    const entry = (await feed()).find((e) => e.freelancerProjectId === m.freelancerId)!;
    expect(entry).toMatchObject({
      link: "https://www.freelancer.com/projects/category/slug",
      seoUrl: "category/slug",
      language: "en",
      client: { country: "US", countryName: "United States", city: "Somewhere", paymentVerified: true },
    });
    expect(entry.listing).toMatchObject({ featured: true, recruiter: true, preferredOnly: true, sealed: false, nda: false, urgent: false, ip: false });
  });

  it("never exposes a client name, a username or the raw upgrade object", async () => {
    await match();
    const res = await w.api.get(`/api/v1/accounts/${w.accountId}/projects`);
    expect(JSON.stringify(res.body)).not.toMatch(/owner_info|username|display_name|"upgrades"/);
  });
});

describe("myBid", () => {
  it("is null until the account bids, then says what the bid is", async () => {
    const m = await match();
    expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.myBid).toBeNull();
    const placed = await w.api.post(`/api/v1/accounts/${w.accountId}/projects/${m.projectId}/bids`).send({});
    expect(placed.status).toBe(201);
    const after = (await feed()).find((e) => e.freelancerProjectId === m.freelancerId)!;
    expect(after.myBid).toMatchObject({ status: "simulated", source: "quick" });
    expect(after.myBid?.bidId).toBe(placed.body.data.bid.id);
  });

  it("does not show another account's bid", async () => {
    const m = await match();
    const other = await w.addSecondUser();
    await w.pool.query("INSERT INTO bids (account_id, project_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status) SELECT $1, $2, $3, 't', now(), 'USD', 'quick', 'basic', 10, 1, 'x', 'placed'", [other.accountId, m.projectId, m.freelancerId]);
    expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.myBid).toBeNull();
  });
});

describe("filters", () => {
  it("projectType keeps only fixed or only hourly projects", async () => {
    const fixed = await match({ project: { type: "fixed" } });
    const hourly = await match({ project: { type: "hourly", budget: { minimum: 15, maximum: 25 } } });
    expect(ids(await feed("?projectType=hourly"))).toContain(hourly.freelancerId);
    expect(ids(await feed("?projectType=hourly"))).not.toContain(fixed.freelancerId);
    expect(ids(await feed("?projectType=fixed"))).toContain(fixed.freelancerId);
    expect(ids(await feed("?projectType=fixed"))).not.toContain(hourly.freelancerId);
  });

  it("listing keeps projects that carry ANY of the listed types, reading the client's flags first", async () => {
    const featured = await match({ details: { upgrades: { pf_only: false, featured: true } } });
    const recruiter = await match({ details: { upgrades: { pf_only: false, recruiter: true } } });
    const plain = await match({ details: { upgrades: { pf_only: false } } });
    const both = ids(await feed("?listing=featured,recruiter"));
    expect(both).toEqual(expect.arrayContaining([featured.freelancerId, recruiter.freelancerId]));
    expect(both).not.toContain(plain.freelancerId);
    expect(ids(await feed("?listing=recruiter"))).toEqual(expect.not.arrayContaining([featured.freelancerId]));
    expect(ids(await feed("?listing=recruiter"))).toContain(recruiter.freelancerId);
  });

  it("rejects an unknown listing type with a 400", async () => {
    const res = await w.api.get(`/api/v1/accounts/${w.accountId}/projects?listing=shiny`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("the suggested price", () => {
  it("comes from the account's rules, is the same on every read, and costs no call to Freelancer", async () => {
    const m = await match({ project: { budget: { minimum: 250, maximum: 750 } } });
    w.fln.calls.length = 0;
    const first = (await feed()).find((e) => e.freelancerProjectId === m.freelancerId)!;
    const second = (await feed()).find((e) => e.freelancerProjectId === m.freelancerId)!;
    expect(first.suggested).toEqual({ amount: 500, currency: "USD", periodDays: 7 });
    expect(second.suggested).toEqual(first.suggested);
    expect(w.fln.calls).toHaveLength(0);
  });

  it("follows the pricing rules when they change", async () => {
    const m = await match({ project: { budget: { minimum: 250, maximum: 750 } } });
    await w.container.services.pricing.updateSettings(w.userId, w.accountId, { lowerPct: 70, higherPct: 70, defaultPeriodDays: 4 });
    try {
      expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.suggested).toEqual({ amount: 350, currency: "USD", periodDays: 4 });
    } finally {
      await w.container.services.pricing.updateSettings(w.userId, w.accountId, { lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
    }
  });

  it("is null for a project with no usable budget", async () => {
    const m = await match({ project: { budget: { minimum: 250 } } });
    expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.suggested).toBeNull();
  });
});

describe("AI eligibility", () => {
  it("says whether the AI filters would give the project an AI bid, and aiMismatch keeps only the ones they would not", async () => {
    const m = await match({ project: { budget: { minimum: 250, maximum: 750 } } });
    expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.aiEligible).toBe(true);

    const current = await w.container.services.filters.get(w.accountId, "ai");
    const { kind: _kind, ...settings } = current;
    await w.container.services.filters.replace(w.userId, w.accountId, "ai", { ...settings, minFixedUsd: 5000 });
    try {
      expect((await feed()).find((e) => e.freelancerProjectId === m.freelancerId)?.aiEligible).toBe(false);
      expect(ids(await feed("?aiMismatch=true"))).toContain(m.freelancerId);
    } finally {
      await w.container.services.filters.replace(w.userId, w.accountId, "ai", settings);
    }
    expect(ids(await feed("?aiMismatch=true"))).not.toContain(m.freelancerId);
  });
});
