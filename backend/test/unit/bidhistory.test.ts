import { describe, expect, it } from "vitest";
import { classifyBidError, describeErrorCode, failureCode } from "../../src/infra/freelancer/classify.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { judgeWithdrawn } from "../../src/modules/bids/bids.import.js";
import { BID_STATES, stateOf } from "../../src/modules/bids/bids.state.js";
import { exportQuery, historyQuery, summaryQuery } from "../../src/modules/bids/bids.dto.js";

const at = new Date("2026-11-25T00:00:00Z");

describe("stateOf", () => {
  it("is the status, except that a placed bid may have been withdrawn or have vanished", () => {
    expect(stateOf({ status: "placed", vanishedAt: null, withdrawnAt: null })).toBe("placed");
    expect(stateOf({ status: "placed", vanishedAt: at, withdrawnAt: null })).toBe("vanished");
    expect(stateOf({ status: "placed", vanishedAt: null, withdrawnAt: at })).toBe("withdrawn");
    for (const status of ["simulated", "failed", "pending"] as const) expect(stateOf({ status, vanishedAt: null, withdrawnAt: null })).toBe(status);
  });

  it("calls a bid that is gone vanished even when it was also withdrawn, and never marks a bid that was not placed", () => {
    expect(stateOf({ status: "placed", vanishedAt: at, withdrawnAt: at })).toBe("vanished");
    expect(stateOf({ status: "failed", vanishedAt: at, withdrawnAt: at })).toBe("failed");
  });

  it("lists every state once", () => {
    expect(new Set(BID_STATES).size).toBe(BID_STATES.length);
  });
});

describe("describeErrorCode", () => {
  it("says in plain words what every code the classifier can store means", () => {
    const refusals = [
      ["ProjectExceptionCodes.UNLISTED_NOT_PREFERRED", 403],
      ["ProjectExceptionCodes.PROJECT_DELETED", 400],
      ["ProjectExceptionCodes.BID_LIMIT_EXCEEDED", 400],
      ["ProjectExceptionCodes.RESTRICTED_FROM_BIDDING", 400],
      ["ProjectExceptionCodes.BID_DESCRIPTION_CONTAINS_EMAIL", 400],
      ["ProjectExceptionCodes.DUPLICATE_BID", 409],
      ["ProjectExceptionCodes.BID_TOO_EARLY", 400],
    ] as const;
    for (const [code, status] of refusals) {
      const stored = failureCode(classifyBidError(new FlnError("x", { status, errorCode: code })));
      expect(describeErrorCode(stored), stored).toEqual(expect.any(String));
    }
    expect(describeErrorCode("PREFERRED_ONLY")).toBe("Only Preferred Freelancers can bid on this project.");
  });

  it("covers what BidPilot itself records", () => {
    for (const code of ["RETRY", "TOKEN_EXPIRED", "LIMIT_REACHED", "KILL_SWITCH", "INTERRUPTED"]) expect(describeErrorCode(code), code).toEqual(expect.any(String));
  });

  it("names an unrecognised refusal without hiding what it was", () => {
    expect(describeErrorCode("UNRECOGNISED:400:ProjectExceptionCodes.SOMETHING_NEW")).toContain("400:ProjectExceptionCodes.SOMETHING_NEW");
    expect(describeErrorCode("400:ProjectExceptionCodes.SOMETHING_NEW")).toContain("does not recognise");
  });

  it("does not answer for codes it does not know, or for no code, and is not fooled by object property names", () => {
    expect(describeErrorCode(null)).toBeNull();
    expect(describeErrorCode("")).toBeNull();
    expect(describeErrorCode("NOT_A_CODE")).toBeNull();
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(describeErrorCode(name), name).toBeNull();
  });
});

describe("judgeWithdrawn", () => {
  const mine = (id: number, freelancerBidId: number, withdrawnAt: Date | null = null) => ({ id, freelancerBidId, withdrawnAt });

  it("marks the bids the bidder retracted and leaves the others", () => {
    expect(judgeWithdrawn({ listed: [{ bidId: 10 }], retractedBidIds: [20], mine: [mine(1, 10), mine(2, 20), mine(3, 30)] })).toEqual({ withdraw: [2], reinstated: [] });
  });

  it("does not mark a withdrawn bid again", () => {
    expect(judgeWithdrawn({ listed: [], retractedBidIds: [20], mine: [mine(2, 20, at)] })).toEqual({ withdraw: [], reinstated: [] });
  });

  it("clears the mark when the bid is listed as active again, but not when it is merely missing", () => {
    expect(judgeWithdrawn({ listed: [{ bidId: 20 }], retractedBidIds: [], mine: [mine(2, 20, at)] })).toEqual({ withdraw: [], reinstated: [2] });
    expect(judgeWithdrawn({ listed: [], retractedBidIds: [], mine: [mine(2, 20, at)] })).toEqual({ withdraw: [], reinstated: [] });
  });
});

describe("the history queries", () => {
  const range = { from: "2026-11-01", to: "2026-11-07" };

  it("accept a state, who made the bid and a search, and nothing else", () => {
    expect(historyQuery.parse({ ...range, status: "vanished", mode: "auto", q: "  shop " })).toMatchObject({ status: "vanished", mode: "auto", q: "shop" });
    expect(historyQuery.safeParse({ ...range, status: "lost" }).success).toBe(false);
    expect(historyQuery.safeParse({ ...range, mode: "robot" }).success).toBe(false);
    expect(historyQuery.safeParse({ ...range, q: "" }).success).toBe(false);
    expect(historyQuery.safeParse({ ...range, q: "x".repeat(101) }).success).toBe(false);
  });

  it("leave the state out of the summary, which counts every state, and keep the rule that the dates go together", () => {
    expect(summaryQuery.parse({ ...range, status: "failed", mode: "manual" })).not.toHaveProperty("status");
    expect(summaryQuery.safeParse({ from: "2026-11-01" }).success).toBe(false);
  });

  it("let a spreadsheet ask for every state, and still need a whole range of at most 31 days", () => {
    expect(exportQuery.parse({ ...range, status: "all" })).toMatchObject({ status: "all" });
    expect(exportQuery.parse(range)).not.toHaveProperty("status");
    expect(exportQuery.safeParse({ from: "2026-10-01", to: "2026-11-15" }).success).toBe(false);
  });
});
