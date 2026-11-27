import { describe, expect, it } from "vitest";
import { PROJECT_DELETED, UNLISTED_NOT_PREFERRED, classifyBidError } from "../../src/infra/freelancer/classify.js";
import { LiveBidGateway, RecordingBidGateway } from "../../src/infra/freelancer/bidGateway.js";
import { LocalRateLimitError } from "../../src/infra/freelancer/rateLimited.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import type { RateBudget } from "../../src/infra/redis/rateBudget.js";
import { allowanceStatus, allowanceWindowStart } from "../../src/modules/bids/index.js";
import { autobidSummary, describeDuration } from "../../src/modules/autobid/index.js";
import { sourceLabel } from "../../src/modules/bids/index.js";

const TOKEN = "SECRET-TOKEN-VALUE-0123456789";
const REQUEST = { freelancerProjectId: 40_833_189, bidderId: 95_650_018, amount: 500, periodDays: 7, description: "A proposal text" };

describe("classifyBidError", () => {
  it("a Preferred-only refusal is a skip, not a failure (seen live)", () => {
    expect(classifyBidError(new FlnError("HTTP 403", { status: 403, errorCode: UNLISTED_NOT_PREFERRED }))).toEqual({ action: "skip", code: "PREFERRED_ONLY" });
  });
  it("a project removed after it was posted is a skip, not a failure (seen live 2026-11-27)", () => {
    expect(classifyBidError(new FlnError("HTTP 400", { status: 400, errorCode: PROJECT_DELETED }))).toEqual({ action: "skip", code: "PROJECT_DELETED" });
    // Only that exact answer: another 400, or the same code on another status, still fails closed.
    expect(classifyBidError(new FlnError("HTTP 400", { status: 400, errorCode: "ProjectExceptionCodes.SOMETHING_ELSE" })).action).toBe("unrecognised");
    expect(classifyBidError(new FlnError("HTTP 403", { status: 403, errorCode: PROJECT_DELETED })).action).toBe("unrecognised");
  });
  it("401 means the token no longer works", () => {
    expect(classifyBidError(new FlnError("HTTP 401", { status: 401, fatal: true }))).toEqual({ action: "token_expired" });
  });
  it("429, 5xx, network trouble and our own budget are transient", () => {
    expect(classifyBidError(new FlnError("HTTP 500", { status: 500, retryable: true }))).toEqual({ action: "retry", afterMs: null });
    expect(classifyBidError(new FlnError("network error", { retryable: true }))).toEqual({ action: "retry", afterMs: null });
    expect(classifyBidError(new LocalRateLimitError("bids", 12_000))).toEqual({ action: "retry", afterMs: 12_000 });
  });
  it("anything else is unrecognised and fails closed, because the restriction codes were never observed", () => {
    expect(classifyBidError(new FlnError("HTTP 403", { status: 403, errorCode: "SomeNewRestriction.LOW_QUALITY_BIDS" }))).toEqual({ action: "unrecognised", code: "403:SomeNewRestriction.LOW_QUALITY_BIDS" });
    expect(classifyBidError(new FlnError("HTTP 400", { status: 400 }))).toEqual({ action: "unrecognised", code: "400:none" });
    // A different 403 must not be mistaken for the Preferred-only case.
    expect(classifyBidError(new FlnError("HTTP 403", { status: 403, errorCode: "Other" })).action).toBe("unrecognised");
  });
  it("does not swallow a bug", () => {
    expect(() => classifyBidError(new TypeError("boom"))).toThrow(TypeError);
  });
});

describe("RecordingBidGateway", () => {
  it("sends nothing and remembers what it was asked to send", async () => {
    const g = new RecordingBidGateway();
    expect(await g.place(7, REQUEST)).toEqual({ kind: "simulated" });
    expect(g.recorded).toEqual([{ accountId: 7, bid: REQUEST }]);
  });
});

describe("LiveBidGateway (with a fake fetch: nothing here reaches Freelancer)", () => {
  const budget = (allow = true): RateBudget => ({ acquire: () => Promise.resolve({ allowed: allow, retryAfterMs: 4_000 }) }) as unknown as RateBudget;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  function gateway(handler: (url: URL, init: RequestInit) => Response | Promise<Response>, allow = true) {
    const calls: { url: URL; init: RequestInit }[] = [];
    const fetchImpl = ((url: URL, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(handler(url, init));
    }) as unknown as typeof fetch;
    return { calls, gateway: new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget: budget(allow), fetchImpl }) };
  }

  it("checks for an existing bid first, then posts the verified payload", async () => {
    const { calls, gateway: g } = gateway((url, init) => (init.method === "GET" ? json(200, { result: { bids: [] } }) : json(200, { result: { id: 499_387_416 } })));
    expect(await g.place(7, REQUEST)).toEqual({ kind: "placed", freelancerBidId: 499_387_416 });
    expect(calls.map((c) => c.init.method)).toEqual(["GET", "POST"]);
    expect(calls[0]?.url.search).toContain("projects%5B%5D=40833189");
    expect(calls[0]?.url.search).toContain("bidders%5B%5D=95650018");
    expect(JSON.parse(calls[1]?.init.body as string)).toEqual({ project_id: 40_833_189, bidder_id: 95_650_018, amount: 500, period: 7, milestone_percentage: 100, description: "A proposal text" });
    expect((calls[1]?.init.headers as Record<string, string>)["freelancer-oauth-v1"]).toBe(TOKEN);
  });

  it("finds a bid that already exists and does NOT post a second one (a retry after a lost response)", async () => {
    const { calls, gateway: g } = gateway(() => json(200, { result: { bids: [{ id: 123 }] } }));
    expect(await g.place(7, REQUEST)).toEqual({ kind: "placed", freelancerBidId: 123 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.method).toBe("GET");
  });

  it("maps Freelancer's refusals to errors that carry the status and code only", async () => {
    const { gateway: g } = gateway((_u, init) => (init.method === "GET" ? json(200, { result: { bids: [] } }) : json(403, { error_code: UNLISTED_NOT_PREFERRED, message: "You must be a Preferred Freelancer" })));
    const err = (await g.place(7, REQUEST).catch((e: unknown) => e)) as FlnError;
    expect(err).toBeInstanceOf(FlnError);
    expect([err.status, err.errorCode]).toEqual([403, UNLISTED_NOT_PREFERRED]);
    expect(classifyBidError(err)).toEqual({ action: "skip", code: "PREFERRED_ONLY" });
    expect(err.message + JSON.stringify(err) + String(err.stack)).not.toMatch(new RegExp(`${TOKEN}|A proposal text|example\\.test`));
  });

  it("marks 429 and 5xx retryable and 401 fatal", async () => {
    for (const [status, retryable, fatal] of [[429, true, false], [503, true, false], [401, false, true], [400, false, false]] as const) {
      const { gateway: g } = gateway((_u, init) => (init.method === "GET" ? json(200, { result: { bids: [] } }) : json(status, { error_code: "X" })));
      const err = (await g.place(7, REQUEST).catch((e: unknown) => e)) as FlnError;
      expect([err.retryable, err.fatal], String(status)).toEqual([retryable, fatal]);
    }
  });

  it("a network failure after sending is retryable, and the next attempt will look for the bid first", async () => {
    const g = new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget: budget(), fetchImpl: () => Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } })) });
    const err = (await g.place(7, REQUEST).catch((e: unknown) => e)) as FlnError;
    expect(err.retryable).toBe(true);
    expect(err.message).toContain("ECONNRESET");
  });

  it("sends nothing at all when our own bid budget is used up", async () => {
    const { calls, gateway: g } = gateway(() => json(200, {}), false);
    await expect(g.place(7, REQUEST)).rejects.toBeInstanceOf(LocalRateLimitError);
    expect(calls).toHaveLength(0);
  });
});

describe("allowance window", () => {
  const at = (iso: string) => new Date(iso);
  it("starts at the most recent reset day, in UTC", () => {
    expect(allowanceWindowStart(at("2026-11-24T12:00:00Z"), 1).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(allowanceWindowStart(at("2026-11-24T12:00:00Z"), 15).toISOString()).toBe("2026-11-15T00:00:00.000Z");
    expect(allowanceWindowStart(at("2026-11-10T12:00:00Z"), 15).toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(allowanceWindowStart(at("2026-01-03T00:00:00Z"), 15).toISOString()).toBe("2025-12-15T00:00:00.000Z");
    expect(allowanceWindowStart(at("2026-11-15T00:00:00Z"), 15).toISOString()).toBe("2026-11-15T00:00:00.000Z");
  });
  it("reports what remains, and no limit when none is configured", () => {
    const start = at("2026-11-01T00:00:00Z");
    expect(allowanceStatus(6, 2, start)).toEqual({ limit: 6, used: 2, remaining: 4, windowStart: start.toISOString() });
    expect(allowanceStatus(6, 9, start).remaining).toBe(0);
    expect(allowanceStatus(null, 9, start)).toMatchObject({ limit: null, remaining: null });
  });
});

describe("autobid summary and labels", () => {
  const base = { enabled: true, timeLimitMinutes: null, timeLimitUntil: null, bidsLimit: null, bidsPlaced: 0 };
  it("describes durations and limits the way the PRD does", () => {
    expect(describeDuration(60)).toBe("1 hour");
    expect(describeDuration(90)).toBe("1 hour 30 minutes");
    expect(describeDuration(45)).toBe("45 minutes");
    expect(autobidSummary({ ...base, enabled: false }, new Date()).text).toBe("Autobidding is off");
    expect(autobidSummary({ ...base, timeLimitMinutes: 60, bidsLimit: 10 }, new Date()).text).toBe("Will stop after 1 hour or 10 bids, whichever happens first");
  });
  it("labels bids by origin (PRD FR-152)", () => {
    expect(sourceLabel("autobid")).toBe("Using BidPilot");
    expect(sourceLabel("quick")).toBe("Using BidPilot");
    expect(sourceLabel("external")).toBe("Custom Bid");
  });
});
