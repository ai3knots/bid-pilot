import { describe, expect, it } from "vitest";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { LocalRateLimitError, bucketForPath } from "../../src/infra/freelancer/rateLimited.js";
import { IngestRunner, backoffMs, type IngestService, type IngestSettings, type Lease, type PollSummary } from "../../src/modules/ingest/index.js";
import { decodeCursor, encodeCursor } from "../../src/modules/projects/index.js";
import { ValidationError } from "../../src/shared/errors/appError.js";
import { captureLogger } from "../helpers/captureLogger.js";

const settings: IngestSettings = { pollIntervalSeconds: 15, searchLimit: 50, detailsBatch: 20, maxProjectAgeSeconds: 900, retentionDays: 7, skillsPerQuery: 50 };
const summary = (over: Partial<PollSummary> = {}): PollSummary => ({ outcome: "ok", accountId: 1, tokenSource: "account", returned: 3, newProjects: 0, staleProjects: 0, malformed: 0, evaluations: 0, wouldBid: 0, pending: 0, rateRemaining: 190, durationMs: 5, ...over });

describe("backoffMs", () => {
  const interval = 15_000;
  it("waits exactly as long as our own budget needs, within sane limits", () => {
    expect(backoffMs(new LocalRateLimitError("search_details", 20_000), 1, interval)).toBe(20_000);
    expect(backoffMs(new LocalRateLimitError("search_details", 100), 1, interval)).toBe(5_000);
    expect(backoffMs(new LocalRateLimitError("search_details", 9_999_999), 1, interval)).toBe(120_000);
  });
  it("waits at least a minute after Freelancer's own 429", () => {
    expect(backoffMs(new FlnError("429", { status: 429, retryable: true }), 1, interval)).toBe(60_000);
  });
  it("backs off a rejected token from 30 seconds up to 10 minutes instead of knocking every 30 seconds for ever", () => {
    const rejected = new FlnError("401", { status: 401, fatal: true });
    expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map((n) => backoffMs(rejected, n, interval))).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000, 600_000, 600_000]);
    // A suspended account (403) is fatal too and backs off the same way.
    expect(backoffMs(new FlnError("403", { status: 403, fatal: true }), 3, interval)).toBe(120_000);
    // A failure count of zero (never happens in the runner) still gives the first step, not a fraction of it.
    expect(backoffMs(rejected, 0, interval)).toBe(30_000);
  });
  it("backs off exponentially from the interval for other failures, with a cap", () => {
    const e = new FlnError("500", { status: 500, retryable: true });
    expect([1, 2, 3, 4].map((n) => backoffMs(e, n, interval))).toEqual([30_000, 60_000, 120_000, 120_000]);
    expect(backoffMs(new Error("boom"), 1, interval)).toBe(30_000);
  });
});

describe("rate-limit buckets", () => {
  it("maps request paths to the buckets Freelancer counts them in", () => {
    expect(bucketForPath("/api/projects/0.1/projects/active/")).toBe("search_details");
    expect(bucketForPath("/api/projects/0.1/projects/")).toBe("search_details");
    expect(bucketForPath("/api/projects/0.1/projects/123/bidinfo/")).toBe("bids");
    expect(bucketForPath("/api/projects/0.1/bids/")).toBe("list_bids");
    expect(bucketForPath("/api/users/0.1/self/")).toBe("self");
    expect(bucketForPath("/api/anything/else/")).toBe("search_details");
  });
});

describe("feed cursors", () => {
  it("round-trips and rejects anything else with a validation error", () => {
    const point = { postedAt: new Date("2026-11-24T10:00:00.123Z"), id: 42 };
    expect(decodeCursor(encodeCursor(point))).toEqual(point);
    for (const bad of ["", "not-base64-json", Buffer.from("{}").toString("base64url"), Buffer.from('{"t":"x","i":1}').toString("base64url")]) {
      let caught: unknown;
      try {
        decodeCursor(bad);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(ValidationError);
      expect((caught as ValidationError).code).toBe("VALIDATION_FAILED");
      expect(JSON.stringify((caught as ValidationError).details)).toContain("not a valid cursor");
    }
  });
});

describe("IngestRunner", () => {
  function harness(opts: { leader: boolean; polls: (() => Promise<PollSummary>)[] }) {
    const log = captureLogger();
    const controller = new AbortController();
    const calls = { poll: 0, acquire: 0, release: 0, housekeeping: 0 };
    const waits: number[] = [];
    const lease: Lease = {
      acquireOrRenew: () => (calls.acquire++, Promise.resolve(opts.leader)),
      release: () => (calls.release++, Promise.resolve()),
    };
    const service = {
      housekeeping: () => (calls.housekeeping++, Promise.resolve({ projects: 0, pollRuns: 0 })),
      pollOnce: () => {
        const next = opts.polls[calls.poll++];
        if (!next) {
          controller.abort();
          return Promise.resolve(summary());
        }
        return next();
      },
    } as unknown as IngestService;
    const wait = (ms: number) => {
      waits.push(ms);
      if (!opts.leader && waits.length >= 3) controller.abort();
      return Promise.resolve();
    };
    const runner = new IngestRunner(service, lease, settings, log.logger, wait);
    return { run: () => runner.run(controller.signal), calls, waits, log };
  }

  it("a standby never polls and never releases a lease it does not hold", async () => {
    const h = harness({ leader: false, polls: [() => Promise.resolve(summary())] });
    await h.run();
    expect(h.calls.poll).toBe(0);
    expect(h.calls.release).toBe(0);
    expect(h.calls.acquire).toBeGreaterThanOrEqual(3);
  });

  it("the leader polls at the interval, runs housekeeping first, and releases the lease on the way out", async () => {
    const h = harness({ leader: true, polls: [() => Promise.resolve(summary()), () => Promise.resolve(summary())] });
    await h.run();
    expect(h.calls.poll).toBeGreaterThanOrEqual(2);
    expect(h.calls.housekeeping).toBe(1);
    expect(h.waits.slice(0, 2)).toEqual([15_000, 15_000]);
    expect(h.calls.release).toBe(1);
  });

  it("backs off after a failure, resets after a success, and keeps going", async () => {
    const h = harness({
      leader: true,
      polls: [
        () => Promise.reject(new FlnError("500", { status: 500, retryable: true })),
        () => Promise.reject(new FlnError("500", { status: 500, retryable: true })),
        () => Promise.resolve(summary()),
      ],
    });
    await h.run();
    expect(h.waits.slice(0, 3)).toEqual([30_000, 60_000, 15_000]);
    expect(h.log.text()).toContain("poll failed");
  });

  const net = () => Promise.reject(new FlnError("network error (UND_ERR_CONNECT_TIMEOUT)", { retryable: true }));

  it("tries a network failure again at once, pauses one second, and counts no failure when the retry succeeds", async () => {
    const h = harness({ leader: true, polls: [net, () => Promise.resolve(summary())] });
    await h.run();
    expect(h.waits.slice(0, 2)).toEqual([1_000, 15_000]);
    expect(h.log.text()).not.toContain("poll failed");
    expect(h.log.text()).toContain("trying again at once");
  });

  it("gives up after two immediate retries and then applies the usual backoff", async () => {
    const h = harness({ leader: true, polls: [net, net, net, () => Promise.resolve(summary())] });
    await h.run();
    expect(h.waits.slice(0, 4)).toEqual([1_000, 1_000, 30_000, 15_000]);
    expect(h.log.text()).toContain("poll failed");
  });

  it("does not retry at once for anything but a network failure (a rejection, a rate limit, a server error)", async () => {
    for (const err of [new FlnError("401", { status: 401, fatal: true }), new FlnError("429", { status: 429, retryable: true }), new FlnError("500", { status: 500, retryable: true })]) {
      const h = harness({ leader: true, polls: [() => Promise.reject(err)] });
      await h.run();
      expect(h.waits[0]).not.toBe(1_000);
      expect(h.calls.poll).toBeLessThanOrEqual(2);
    }
  });

  it("renews the lease before each retry and stands down if another copy took it", async () => {
    const log = captureLogger();
    const controller = new AbortController();
    let polls = 0;
    let acquires = 0;
    const lease: Lease = { acquireOrRenew: () => Promise.resolve(++acquires === 1), release: () => Promise.resolve() };
    const service = { housekeeping: () => Promise.resolve({ projects: 0, pollRuns: 0 }), pollOnce: () => (polls++, net()) } as unknown as IngestService;
    const waits: number[] = [];
    const runner = new IngestRunner(service, lease, settings, log.logger, (ms) => (waits.push(ms), waits.length >= 3 ? controller.abort() : undefined, Promise.resolve()));
    await runner.run(controller.signal);
    expect(polls).toBe(1);
    expect(acquires).toBeGreaterThanOrEqual(2);
  });

  it("slows right down when Freelancer's rate window is nearly used up", async () => {
    const h = harness({ leader: true, polls: [() => Promise.resolve(summary({ rateRemaining: 5 }))] });
    await h.run();
    expect(h.waits[0]).toBe(60_000);
  });

  it("is quiet when nothing happens: logs the first poll and polls with news, not every poll", async () => {
    const h = harness({ leader: true, polls: [() => Promise.resolve(summary()), () => Promise.resolve(summary()), () => Promise.resolve(summary({ newProjects: 2 })), () => Promise.resolve(summary())] });
    await h.run();
    const logged = h.log.lines().filter((l) => l["msg"] === "poll complete");
    expect(logged.map((l) => l["poll"])).toEqual([1, 3]);
  });
});
