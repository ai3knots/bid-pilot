import { describe, expect, it } from "vitest";
import { PROJECT_DELETED, TOO_EARLY_RETRY_MS, UNLISTED_NOT_PREFERRED, classifyBidError, failureCode, failureMessage } from "../../src/infra/freelancer/classify.js";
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

// Every refusal the Freelancer docs list for "Create a Bid" (Projects // Bids, responses 400, 403 and 409), with its documented status.
describe("the documented refusals of Create a Bid", () => {
  const refusal = (status: number, code: string) => classifyBidError(new FlnError(`HTTP ${status}`, { status, errorCode: code }));
  const P = (name: string) => `ProjectExceptionCodes.${name}`;

  it.each([
    [403, P("UNLISTED_NOT_PREFERRED"), "PREFERRED_ONLY"],
    [403, P("BIDDER_NOT_INVITED"), "BIDDER_NOT_INVITED"],
    [403, P("BIDDER_NOT_QUALIFIED"), "BIDDER_NOT_QUALIFIED"],
    [403, P("BIDDER_OUT_OF_RANGE"), "BIDDER_OUT_OF_RANGE"],
    [403, P("NDA_NOT_SIGNED"), "NDA_NOT_SIGNED"],
    [400, P("PROJECT_DELETED"), "PROJECT_DELETED"],
    [400, P("PROJECT_NOT_ACTIVE"), "PROJECT_NOT_ACTIVE"],
    [400, P("INVALID_PROJECT"), "INVALID_PROJECT"],
    [400, P("BIDDER_OWNS_PROJECT"), "BIDDER_OWNS_PROJECT"],
    [400, P("SKILL_REQUIREMENTS_NOT_MET"), "SKILL_REQUIREMENTS_NOT_MET"],
    [400, P("RESTRICTED_FROM_BIDDING_PREMIUM"), "RESTRICTED_FROM_BIDDING_PREMIUM"],
    [400, P("RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED"), "RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED"],
  ])("%i %s is about the project: skip it, never a failure and never a reason to restrict the account", (status, code, expected) => {
    expect(refusal(status, code)).toEqual({ action: "skip", code: expected });
  });

  it.each([
    [400, P("BID_LIMIT_EXCEEDED"), "BID_LIMIT_EXCEEDED", false],
    [400, P("RESTRICTED_FROM_BIDDING"), "RESTRICTED_FROM_BIDDING", true],
    [400, P("EMAIL_VERIFICATION_REQUIRED"), "EMAIL_VERIFICATION_REQUIRED", false],
    [400, P("MUST_RESPOND_TO_EXISTING_PROJECT_AWARD"), "MUST_RESPOND_TO_EXISTING_PROJECT_AWARD", false],
    [403, "AuthorisationExceptionCodes.PERMISSION_DENIED", "PERMISSION_DENIED", false],
  ] as const)("%i %s is about the account: autobidding stops with the reason (only a real restriction restricts it)", (status, code, expected, restrict) => {
    expect(refusal(status, code)).toEqual({ action: "stop_autobid", code: expected, restrict });
  });

  it.each([
    [400, P("BID_AMOUNT_INVALID"), "BID_AMOUNT_INVALID"],
    [400, P("BID_PERIOD_INVALID"), "BID_PERIOD_INVALID"],
    [400, P("BID_MILESTONE_INVALID"), "BID_MILESTONE_INVALID"],
    [400, P("BID_DESCRIPTION_INVALID_LENGTH"), "BID_DESCRIPTION_INVALID_LENGTH"],
    [400, P("BID_DESCRIPTION_CONTAINS_EMAIL"), "BID_DESCRIPTION_CONTAINS_EMAIL"],
    [400, P("BID_FIELDS_MISSING"), "BID_FIELDS_MISSING"],
    [400, "RestExceptionCodes.BAD_JSON", "BAD_JSON"],
  ])("%i %s means what we sent was rejected: our bug to fix, not a sign about the account", (status, code, expected) => {
    expect(refusal(status, code)).toEqual({ action: "invalid_bid", code: expected });
  });

  it("409 DUPLICATE_BID means the account already has a bid on the project", () => {
    expect(refusal(409, P("DUPLICATE_BID"))).toEqual({ action: "already_bid" });
  });

  it("400 BID_TOO_EARLY (seen live 2026-11-30, not in the docs) is retried after a few seconds", () => {
    expect(refusal(400, P("BID_TOO_EARLY"))).toEqual({ action: "too_early", afterMs: TOO_EARLY_RETRY_MS });
    expect(TOO_EARLY_RETRY_MS).toBeLessThanOrEqual(15_000);
  });

  it("a known code on the wrong status is not trusted: it still fails closed", () => {
    for (const [status, code] of [[400, P("DUPLICATE_BID")], [403, P("PROJECT_DELETED")], [500, P("BID_TOO_EARLY")], [400, "AuthorisationExceptionCodes.PERMISSION_DENIED"]] as const) {
      expect(refusal(status, code).action, `${status} ${code}`).toBe("unrecognised");
    }
  });

  it("a 401 stays a token problem even when the body carries a known code", () => {
    expect(refusal(401, P("PROJECT_DELETED"))).toEqual({ action: "token_expired" });
  });

  it("gives every documented refusal a stored name and a sentence, and the transient ones none", () => {
    for (const [status, code] of [[403, P("UNLISTED_NOT_PREFERRED")], [400, P("BID_LIMIT_EXCEEDED")], [400, P("BID_AMOUNT_INVALID")], [409, P("DUPLICATE_BID")], [400, P("BID_TOO_EARLY")], [403, P("BIDDER_OUT_OF_RANGE")]] as const) {
      const f = refusal(status, code);
      expect(failureCode(f), code).toMatch(/^[A-Z_]+$/);
      expect(failureMessage(f), code).toEqual(expect.stringMatching(/\S{3,}/));
    }
    expect(failureCode({ action: "retry", afterMs: null })).toBe("RETRY");
    expect(failureMessage({ action: "retry", afterMs: null })).toBeNull();
    expect(failureMessage({ action: "unrecognised", code: "400:x" })).toBeNull();
    expect(failureCode({ action: "unrecognised", code: "400:x" })).toBe("UNRECOGNISED:400:x");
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
  const budget = (allow = true): RateBudget => ({ acquire: () => Promise.resolve({ allowed: allow, retryAfterMs: 4_000 }), observe: () => Promise.resolve() }) as unknown as RateBudget;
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

  it("reports the limits Freelancer publishes in its answers to the budget, per bucket, and never fails the bid because of it", async () => {
    const seen: { bucket: string; windows: unknown }[] = [];
    const budget = { acquire: () => Promise.resolve({ allowed: true, retryAfterMs: 0 }), observe: (bucket: string, windows: unknown) => (seen.push({ bucket, windows }), Promise.reject(new Error("redis is down"))) } as unknown as RateBudget;
    const fetchImpl = ((_u: URL, init: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify(init.method === "GET" ? { result: { bids: [] } } : { result: { id: 5 } }), {
          status: 200,
          headers: { "ratelimit-limit": init.method === "GET" ? "400, 400;window=60, 2000;window=3600" : "500, 5000;window=60, 500;window=3600" },
        }),
      )) as unknown as typeof fetch;
    const g = new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget, fetchImpl });
    expect(await g.place(7, REQUEST)).toEqual({ kind: "placed", freelancerBidId: 5 });
    expect(seen).toEqual([
      { bucket: "list_bids", windows: [{ windowSeconds: 60, max: 400 }, { windowSeconds: 3600, max: 2000 }] },
      { bucket: "bids", windows: [{ windowSeconds: 60, max: 5000 }, { windowSeconds: 3600, max: 500 }] },
    ]);
  });

  it("sends nothing at all when our own bid budget is used up", async () => {
    const { calls, gateway: g } = gateway(() => json(200, {}), false);
    await expect(g.place(7, REQUEST)).rejects.toBeInstanceOf(LocalRateLimitError);
    expect(calls).toHaveLength(0);
  });

  describe("sealing: the bid is created, then sealed with PUT action=seal (verified live 2026-12-01)", () => {
    const SEALED = { ...REQUEST, sealed: true };
    const created = (init: RequestInit) => (init.method === "GET" ? json(200, { result: { bids: [] } }) : json(200, { result: { id: 777, sealed: false } }));

    it("posts the bid WITHOUT a sealed field, then seals it with a form body, and says it is sealed", async () => {
      const { calls, gateway: g } = gateway((_u, init) => (init.method === "PUT" ? json(200, { status: "success" }) : created(init)));
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 777, seal: { sealed: true } });
      expect(calls.map((c) => c.init.method)).toEqual(["GET", "POST", "PUT"]);
      expect(JSON.parse(calls[1]?.init.body as string)).not.toHaveProperty("sealed");
      expect(calls[2]?.url.pathname).toBe("/api/projects/0.1/bids/777/");
      expect(calls[2]?.init.body).toBe("action=seal");
      const headers = calls[2]?.init.headers as Record<string, string>;
      expect(headers["content-type"]).toBe("application/x-www-form-urlencoded");
      expect(headers["freelancer-oauth-v1"]).toBe(TOKEN);
    });

    it("does not seal when it was not asked to, and reports nothing about sealing", async () => {
      const { calls, gateway: g } = gateway((_u, init) => created(init));
      expect(await g.place(7, REQUEST)).toEqual({ kind: "placed", freelancerBidId: 777 });
      expect(calls.map((c) => c.init.method)).toEqual(["GET", "POST"]);
    });

    it("a refused seal never fails the bid: it is placed, open, and the reason is reported", async () => {
      const { gateway: g } = gateway((_u, init) => (init.method === "PUT" ? json(400, { error_code: "ProjectExceptionCodes.SOMETHING", message: "no" }) : created(init)));
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 777, seal: { sealed: false, error: "HTTP 400 ProjectExceptionCodes.SOMETHING" } });
    });

    it("a seal call that never reached Freelancer is tried once more, then reported; the bid still stands", async () => {
      let puts = 0;
      const { gateway: g } = gateway((_u, init) => {
        if (init.method !== "PUT") return created(init);
        puts++;
        throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      });
      const out = await g.place(7, SEALED);
      expect(puts).toBe(2);
      expect(out).toMatchObject({ kind: "placed", freelancerBidId: 777, seal: { sealed: false, error: expect.stringContaining("ECONNRESET") } });
    });

    it("a second try that works seals the bid", async () => {
      let puts = 0;
      const { gateway: g } = gateway((_u, init) => {
        if (init.method !== "PUT") return created(init);
        if (++puts === 1) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        return json(200, { status: "success" });
      });
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 777, seal: { sealed: true } });
    });

    it("our own budget running out after the bid was placed leaves it open without failing it", async () => {
      let acquired = 0;
      const limited = { acquire: () => Promise.resolve({ allowed: ++acquired <= 2, retryAfterMs: 1000 }), observe: () => Promise.resolve() } as unknown as RateBudget;
      const calls: string[] = [];
      const fetchImpl = ((_u: URL, init: RequestInit) => (calls.push(init.method ?? ""), Promise.resolve(created(init)))) as unknown as typeof fetch;
      const g = new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget: limited, fetchImpl });
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 777, seal: { sealed: false, error: "LOCAL_RATE_LIMIT" } });
      expect(calls).toEqual(["GET", "POST"]);
    });

    it("anything unforeseen while sealing (the budget store down) still leaves a placed bid", async () => {
      let acquired = 0;
      const broken = { acquire: () => (++acquired <= 2 ? Promise.resolve({ allowed: true, retryAfterMs: 0 }) : Promise.reject(new Error("redis is down"))), observe: () => Promise.resolve() } as unknown as RateBudget;
      const fetchImpl = ((_u: URL, init: RequestInit) => Promise.resolve(created(init))) as unknown as typeof fetch;
      const g = new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget: broken, fetchImpl });
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 777, seal: { sealed: false, error: "UNEXPECTED" } });
    });

    it("a bid Freelancer already returns as sealed is not sealed again", async () => {
      const { calls, gateway: g } = gateway((_u, init) => (init.method === "GET" ? json(200, { result: { bids: [] } }) : json(200, { result: { id: 778, sealed: true } })));
      expect(await g.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 778, seal: { sealed: true } });
      expect(calls.map((c) => c.init.method)).toEqual(["GET", "POST"]);
    });

    it("a retry that finds the bid already placed seals it if it is still open, and leaves it if it is sealed", async () => {
      const open = gateway((_u, init) => (init.method === "PUT" ? json(200, { status: "success" }) : json(200, { result: { bids: [{ id: 123, sealed: false }] } })));
      expect(await open.gateway.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 123, seal: { sealed: true } });
      expect(open.calls.map((c) => c.init.method)).toEqual(["GET", "PUT"]);
      const done = gateway(() => json(200, { result: { bids: [{ id: 123, sealed: true }] } }));
      expect(await done.gateway.place(7, SEALED)).toEqual({ kind: "placed", freelancerBidId: 123, seal: { sealed: true } });
      expect(done.calls.map((c) => c.init.method)).toEqual(["GET"]);
    });

    it("never puts the token, the proposal or the URL in what it reports about a failed seal", async () => {
      const { gateway: g } = gateway((_u, init) => (init.method === "PUT" ? json(403, { error_code: "X", message: `secret ${TOKEN}` }) : created(init)));
      const out = await g.place(7, SEALED);
      expect(JSON.stringify(out)).not.toMatch(new RegExp(`${TOKEN}|A proposal text|example\\.test`));
    });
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
