import { setTimeout as sleep } from "node:timers/promises";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WindowLimit } from "../../src/config/limits.js";
import { LeaderLock } from "../../src/infra/redis/leaderLock.js";
import { RateBudget } from "../../src/infra/redis/rateBudget.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";

let infra: TestInfra;
let redis: Redis;

const limits = (search: WindowLimit[]) => ({ search_details: search, bids: [{ windowSeconds: 3600, max: 3 }], list_bids: [{ windowSeconds: 60, max: 5 }], self: [{ windowSeconds: 3600, max: 5 }], catalog: [{ windowSeconds: 60, max: 5 }] });

beforeAll(async () => {
  infra = await startInfra();
  redis = new Redis(infra.env.REDIS_URL);
}, 240_000);

afterAll(async () => {
  await redis.quit();
  await infra.stop();
});

describe("RateBudget (Redis sliding windows)", () => {
  it("allows up to the limit, then denies and says when a slot frees up", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 60, max: 3 }]), "t1:");
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await budget.acquire("acct:1", "search_details"));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false]);
    expect(results[3]?.retryAfterMs).toBeGreaterThan(55_000);
    expect(results[3]?.retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  it("a denied call is not recorded, so denials never push the window further out", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 60, max: 2 }]), "t2:");
    await budget.acquire("s", "search_details");
    await budget.acquire("s", "search_details");
    for (let i = 0; i < 10; i++) await budget.acquire("s", "search_details");
    expect((await budget.usage("s", "search_details"))[0]).toEqual({ windowSeconds: 60, used: 2, max: 2 });
  });

  it("frees slots as the window slides", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 1, max: 2 }]), "t3:");
    expect((await budget.acquire("s", "search_details")).allowed).toBe(true);
    expect((await budget.acquire("s", "search_details")).allowed).toBe(true);
    expect((await budget.acquire("s", "search_details")).allowed).toBe(false);
    await sleep(1_150);
    expect((await budget.acquire("s", "search_details")).allowed).toBe(true);
  });

  it("checks every window and records in all or none: the tighter window decides", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 60, max: 100 }, { windowSeconds: 3600, max: 2 }]), "t4:");
    expect((await budget.acquire("s", "search_details")).allowed).toBe(true);
    expect((await budget.acquire("s", "search_details")).allowed).toBe(true);
    const denied = await budget.acquire("s", "search_details");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(3_000_000); // the hour window is the one that is full
    const usage = await budget.usage("s", "search_details");
    expect(usage.map((u) => u.used)).toEqual([2, 2]); // the denied call was written to neither window
  });

  it("keeps separate counts per token and per bucket", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 60, max: 1 }]), "t5:");
    expect((await budget.acquire("acct:1", "search_details")).allowed).toBe(true);
    expect((await budget.acquire("acct:1", "search_details")).allowed).toBe(false);
    expect((await budget.acquire("acct:2", "search_details")).allowed).toBe(true);
    expect((await budget.acquire("acct:1", "bids")).allowed).toBe(true);
  });

  it("is atomic under concurrency: 50 simultaneous callers never exceed the limit", async () => {
    const budget = new RateBudget(redis, limits([{ windowSeconds: 60, max: 10 }]), "t6:");
    const results = await Promise.all(Array.from({ length: 50 }, () => budget.acquire("s", "search_details")));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
  });

  it("shares one count across processes (separate connections), and survives a new instance", async () => {
    const other = new Redis(infra.env.REDIS_URL);
    try {
      const a = new RateBudget(redis, limits([{ windowSeconds: 60, max: 2 }]), "t7:");
      const b = new RateBudget(other, limits([{ windowSeconds: 60, max: 2 }]), "t7:");
      expect((await a.acquire("s", "search_details")).allowed).toBe(true);
      expect((await b.acquire("s", "search_details")).allowed).toBe(true);
      expect((await a.acquire("s", "search_details")).allowed).toBe(false);
    } finally {
      await other.quit();
    }
  });
});

describe("LeaderLock", () => {
  it("only one holder at a time; the holder renews; a standby cannot take it or release it", async () => {
    const a = new LeaderLock(redis, "job1", 5_000, "tl1:");
    const b = new LeaderLock(redis, "job1", 5_000, "tl1:");
    expect(await a.acquireOrRenew()).toBe(true);
    expect(await b.acquireOrRenew()).toBe(false);
    expect(await a.acquireOrRenew()).toBe(true); // renew
    await b.release(); // not the holder: must not free it
    expect(await b.acquireOrRenew()).toBe(false);
  });

  it("a release hands the lease over at once", async () => {
    const a = new LeaderLock(redis, "job2", 5_000, "tl2:");
    const b = new LeaderLock(redis, "job2", 5_000, "tl2:");
    await a.acquireOrRenew();
    await a.release();
    expect(await b.acquireOrRenew()).toBe(true);
    expect(await a.acquireOrRenew()).toBe(false);
  });

  it("a holder that stops renewing loses the lease when it expires", async () => {
    const a = new LeaderLock(redis, "job3", 400, "tl3:");
    const b = new LeaderLock(redis, "job3", 400, "tl3:");
    expect(await a.acquireOrRenew()).toBe(true);
    await sleep(550);
    expect(await b.acquireOrRenew()).toBe(true);
    expect(await a.acquireOrRenew()).toBe(false);
  });
});
