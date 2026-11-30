// Tests for the fixes that came out of the Freelancer API audit of 2026-11-30: published rate limits, the account's real standing,
// vanished bids, the system token's expiry, and contact details in proposals. Pure code only: no network, no database.
import { describe, expect, it } from "vitest";
import { fetchStanding, parseStanding } from "../../src/infra/freelancer/accountApi.js";
import { RateLimitedReader, RateTrackingReader } from "../../src/infra/freelancer/rateLimited.js";
import { parseRateLimitWindows, type FlnResponse, type FreelancerReader } from "../../src/infra/freelancer/reader.js";
import { describeSystemToken } from "../../src/modules/admin/index.js";
import { chooseAllowance, STANDING_FRESH_MS } from "../../src/modules/bids/bids.allowance.js";
import { BIDS_PER_PASS, judgeVanished } from "../../src/modules/bids/bids.import.js";
import { checkProposalQuality, findContactDetails } from "../../src/modules/proposals/index.js";

describe("parseRateLimitWindows", () => {
  it("reads every window Freelancer publishes (headers seen live on 2026-11-30)", () => {
    expect(parseRateLimitWindows("200, 200;window=60, 1000;window=3600")).toEqual([{ windowSeconds: 60, max: 200 }, { windowSeconds: 3600, max: 1000 }]); // search
    expect(parseRateLimitWindows("500, 5000;window=60, 500;window=3600")).toEqual([{ windowSeconds: 60, max: 5000 }, { windowSeconds: 3600, max: 500 }]); // bid info
    expect(parseRateLimitWindows("400, 400;window=60, 2000;window=3600")).toEqual([{ windowSeconds: 60, max: 400 }, { windowSeconds: 3600, max: 2000 }]); // bid list
    expect(parseRateLimitWindows("1000, 5000;window=60, 1000;window=3600")).toEqual([{ windowSeconds: 60, max: 5000 }, { windowSeconds: 3600, max: 1000 }]); // self
  });
  it("ignores what it cannot read and never guesses", () => {
    expect(parseRateLimitWindows(null)).toEqual([]);
    expect(parseRateLimitWindows("")).toEqual([]);
    expect(parseRateLimitWindows("50")).toEqual([]); // the tightest limit alone has no window to attach to
    expect(parseRateLimitWindows("50, 50;window=0, x;window=60, 10;window=abc, -5;window=60, 7;window=60")).toEqual([{ windowSeconds: 60, max: 7 }]);
    expect(parseRateLimitWindows("100 ; WINDOW = 30")).toEqual([{ windowSeconds: 30, max: 100 }]);
  });
});

const response = (remaining: number | null, windows: { windowSeconds: number; max: number }[] = []): FlnResponse => ({ status: 200, body: {}, rateLimit: { limit: null, remaining, windows }, ms: 1 });
const readerOf = (...responses: FlnResponse[]): FreelancerReader => {
  let i = 0;
  return { get: <T>() => Promise.resolve(responses[i++ % responses.length] as FlnResponse<T>) };
};

describe("RateTrackingReader", () => {
  it("remembers the lowest headroom of every call, so a poll reports the tightest of its search and its details", async () => {
    const reader = new RateTrackingReader(readerOf(response(190), response(40), response(null), response(120)));
    expect(reader.lowestRemaining).toBeNull();
    for (let i = 0; i < 4; i++) await reader.get("/x");
    expect(reader.lowestRemaining).toBe(40);
  });
});

describe("RateLimitedReader", () => {
  const budget = (seen: unknown[], observe: () => Promise<void> = () => Promise.resolve()) =>
    ({ acquire: () => Promise.resolve({ allowed: true, retryAfterMs: 0 }), observe: (bucket: string, windows: unknown) => (seen.push([bucket, windows]), observe()) }) as never;

  it("tells the budget which limits Freelancer published for the bucket of the call", async () => {
    const seen: unknown[] = [];
    const published = [{ windowSeconds: 60, max: 200 }, { windowSeconds: 3600, max: 1000 }];
    const reader = new RateLimitedReader(readerOf(response(199, published)), budget(seen), "token");
    await reader.get("/api/projects/0.1/projects/active/");
    expect(seen).toEqual([["search_details", published]]);
  });
  it("never fails a call that succeeded because the limits could not be recorded", async () => {
    const reader = new RateLimitedReader(readerOf(response(5)), budget([], () => Promise.reject(new Error("redis is down"))), "token");
    await expect(reader.get("/api/users/0.1/self/")).resolves.toMatchObject({ status: 200 });
  });
});

describe("contact details in a proposal", () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const GOOD = `${words(40)}. I can start right away and deliver in 7 days for $500.`;
  const codes = (text: string) => checkProposalQuality(text).issues.map((i) => i.code);

  it("flags an email address, in any common shape", () => {
    for (const email of ["me@example.com", "first.last+bids@sub.example.co.uk", "ME@EXAMPLE.COM", "a_b-c@x-y.io"]) {
      expect(findContactDetails(`Write to ${email} today.`).email, email).toBe(true);
      expect(codes(`${GOOD} Write to ${email} today.`), email).toEqual(["CONTACT_DETAILS"]);
    }
  });
  it("flags a phone number written the usual ways", () => {
    for (const phone of ["+92 300 1234567", "+1 (555) 123-4567", "0300-1234567", "(555) 123-4567", "555.123.4567", "03001234567", "+44 20 7946 0958"]) {
      expect(findContactDetails(`Call me on ${phone} please.`).phone, phone).toBe(true);
    }
    expect(codes(`${GOOD} Call +92 300 1234567`)).toEqual(["CONTACT_DETAILS"]);
  });
  it("does not flag the numbers a proposal normally holds: prices, ranges, dates, years, counts", () => {
    for (const text of [
      "The budget of $5000-10000 is fine and the price is 1,500,000 PKR.",
      "Delivery by 2026-11-30 or 30/11/2026 at 12.30.",
      "I have 10 years of experience and 150 projects since 2015.",
      "Between 2019 - 2024 (5 years) I built 40 shops; 100 - 2500 USD per project.",
      "Version 3.2.1 of the library, build 20261130, ticket 4455.",
      "Order 12345 and 67890 were both delivered.",
      "Rated 4.9 out of 5 over 312 reviews.",
    ]) {
      expect(findContactDetails(text), text).toEqual({ email: false, phone: false });
    }
    expect(codes(GOOD)).toEqual([]);
  });
  it("says what it found", () => {
    expect(checkProposalQuality(`${GOOD} me@example.com or +92 300 1234567`).issues.find((i) => i.code === "CONTACT_DETAILS")?.message).toContain("email address and a phone number");
  });
});

describe("parseStanding", () => {
  // The shape of the live answer to GET /users/0.1/self/ with membership, balance, limited-account and sanction projections.
  const live = { status: "success", result: { id: 1, account_balances: { bids_remaining: 1303, jobs_remaining: 191, balances: [{ amount: 12.5 }], equivalent_amount: 662.35 }, membership_package: { id: 9, name: "premier", bid_limit: 1500, bid_refresh_rate: 1 }, limited_account: false, user_sanctions: [] } };

  it("keeps the figures and flags it needs, and nothing else", () => {
    expect(parseStanding(live)).toEqual({ bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 });
  });
  it("reports what is missing as null, never as a guess", () => {
    expect(parseStanding({ result: { id: 1 } })).toEqual({ bidsRemaining: null, bidLimit: null, membership: null, limited: null, sanctions: null });
    expect(parseStanding(null)).toEqual({ bidsRemaining: null, bidLimit: null, membership: null, limited: null, sanctions: null });
    expect(parseStanding({ result: { account_balances: { bids_remaining: -3 }, membership_package: { bid_limit: "many", name: "  " }, limited_account: "no", user_sanctions: { a: 1 } } })).toEqual({ bidsRemaining: null, bidLimit: null, membership: null, limited: null, sanctions: null });
  });
  it("counts sanctions and reads a limited account", () => {
    expect(parseStanding({ result: { limited_account: true, user_sanctions: [{ id: 1 }, { id: 2 }] } })).toMatchObject({ limited: true, sanctions: 2 });
  });
  it("asks for exactly the four projections a personal token may read (bid_quality_details answers 403 for it)", async () => {
    const calls: unknown[] = [];
    const reader: FreelancerReader = { get: <T>(path: string, params?: unknown) => (calls.push([path, params]), Promise.resolve(response(1) as FlnResponse<T>)) };
    await fetchStanding(reader);
    expect(calls).toEqual([["/api/users/0.1/self/", { membership_details: true, balance_details: true, limited_account: true, sanction_details: true }]]);
  });
});

describe("chooseAllowance", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const local = { limit: 100, used: 10, remaining: 90, windowStart: "2026-11-01T00:00:00.000Z" };
  const at = (msAgo: number) => new Date(now.getTime() - msAgo);

  it("uses Freelancer's own count while it is fresh: it includes the bids a person placed by hand", () => {
    expect(chooseAllowance(local, { bidsRemaining: 1303, bidLimit: 1500, syncedAt: at(60_000) }, now)).toEqual({ limit: 1500, used: 197, remaining: 1303, windowStart: local.windowStart, source: "freelancer", syncedAt: at(60_000).toISOString() });
  });
  it("keeps the local limit when Freelancer sent the count without the plan's limit", () => {
    expect(chooseAllowance(local, { bidsRemaining: 40, bidLimit: null, syncedAt: at(1000) }, now)).toMatchObject({ limit: 100, used: 60, remaining: 40, source: "freelancer" });
    expect(chooseAllowance({ ...local, limit: null, remaining: null }, { bidsRemaining: 40, bidLimit: null, syncedAt: at(1000) }, now)).toMatchObject({ limit: null, remaining: 40, source: "freelancer" });
  });
  it("a plan with no bids left stops bidding: remaining is exactly 0", () => {
    expect(chooseAllowance(local, { bidsRemaining: 0, bidLimit: 1500, syncedAt: at(1000) }, now).remaining).toBe(0);
  });
  it("falls back to the local count when Freelancer's figure is stale, missing or incomplete", () => {
    expect(chooseAllowance(local, { bidsRemaining: 5, bidLimit: 1500, syncedAt: at(STANDING_FRESH_MS + 1000) }, now)).toEqual({ ...local, source: "local", syncedAt: null });
    expect(chooseAllowance(local, null, now)).toEqual({ ...local, source: "local", syncedAt: null });
    expect(chooseAllowance(local, { bidsRemaining: null, bidLimit: 1500, syncedAt: at(1000) }, now).source).toBe("local");
  });
});

describe("judgeVanished", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const listed = (...ids: number[]) => ids.map((bidId, i) => ({ bidId, submittedAt: ago(30 + i) }));
  const mine = (id: number, freelancerBidId: number, minutesAgo: number, vanishedAt: Date | null = null) => ({ id, freelancerBidId, placedAt: ago(minutesAgo), vanishedAt });

  it("calls a placed bid vanished when a short list (the whole history) does not hold it", () => {
    expect(judgeVanished({ listed: listed(10, 11), retractedBidIds: [], entries: 2, limit: BIDS_PER_PASS, mine: [mine(1, 10, 60), mine(2, 99, 60)], now })).toEqual({ vanish: [2], reappeared: [] });
  });
  it("never judges a bid that is only minutes old, or one already marked", () => {
    expect(judgeVanished({ listed: listed(10), retractedBidIds: [], entries: 1, limit: BIDS_PER_PASS, mine: [mine(1, 99, 3), mine(2, 98, 120, ago(60))], now }).vanish).toEqual([]);
  });
  it("a withdrawn bid still exists on Freelancer, so it is not vanished", () => {
    expect(judgeVanished({ listed: listed(10), retractedBidIds: [77], entries: 2, limit: BIDS_PER_PASS, mine: [mine(1, 77, 90)], now }).vanish).toEqual([]);
  });
  it("a full list says nothing about bids older than its oldest entry, only about newer ones", () => {
    const full = Array.from({ length: BIDS_PER_PASS }, (_, i) => ({ bidId: 1000 + i, submittedAt: ago(30 + i) })); // oldest is 30 + 49 = 79 minutes old
    const result = judgeVanished({ listed: full, retractedBidIds: [], entries: BIDS_PER_PASS, limit: BIDS_PER_PASS, mine: [mine(1, 5, 200), mine(2, 6, 40)], now });
    expect(result.vanish).toEqual([2]); // the 200-minute-old one is beyond the list: unknown, not vanished
  });
  it("clears the mark when a bid is listed again", () => {
    expect(judgeVanished({ listed: listed(10), retractedBidIds: [], entries: 1, limit: BIDS_PER_PASS, mine: [mine(1, 10, 120, ago(30))], now })).toEqual({ vanish: [], reappeared: [1] });
  });
});

describe("describeSystemToken", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  it("knows nothing without a generation date", () => {
    expect(describeSystemToken(undefined, 30, now)).toEqual({ generatedAt: null, expiresAt: null, daysLeft: null, expired: false, expiringSoon: false });
    expect(describeSystemToken("not a date", 30, now).expiresAt).toBeNull();
  });
  it("counts the lifetime from the day the token was generated", () => {
    expect(describeSystemToken("2026-11-27", 30, now)).toMatchObject({ generatedAt: "2026-11-27T00:00:00.000Z", expiresAt: "2026-12-27T00:00:00.000Z", daysLeft: 27, expired: false, expiringSoon: false });
  });
  it("warns within five days and reports an expired one", () => {
    expect(describeSystemToken("2026-11-04", 30, now)).toMatchObject({ daysLeft: 4, expiringSoon: true, expired: false });
    expect(describeSystemToken("2026-10-20", 30, now)).toMatchObject({ daysLeft: 0, expired: true, expiringSoon: false });
  });
});
