import { LocalRateLimitError } from "./rateLimited.js";
import { FlnError } from "./reader.js";

/**
 * What to do about a failed bid, decided from what Freelancer said. The refusal codes below are the ones the Freelancer
 * documentation lists for "Create a Bid" (Projects // Bids, responses 400, 403 and 409) plus `BID_TOO_EARLY`, which the docs do
 * not list but Freelancer answered live on 2026-11-30. Each code is matched together with its documented HTTP status, so a
 * known code that arrives with an unexpected status is still treated as unrecognised.
 *
 *   skip         the project, not the account, is the problem: do not retry, give the slot back, never count it toward
 *                restricting the account.
 *   already_bid  the account already has a bid on the project (409): nothing to do, nothing failed.
 *   too_early    the project is too new for a bid right now: try again in a few seconds.
 *   stop_autobid the account, not the project, cannot bid (no bids left, restricted, unverified email): turn autobidding off
 *                and say why. A genuine Freelancer restriction also sets the account to `restricted`.
 *   invalid_bid  Freelancer rejected what we sent (amount, period, proposal): our bug, not a restriction. Fail this bid, say so.
 *   401          the token no longer works.
 *   429, 5xx, network, our own budget: transient, try again later.
 * Anything else is "unrecognised", which the orchestrator treats as a reason to stop and, if it repeats, to restrict the
 * account: failing closed protects the account from a restriction we cannot recognise.
 */
export type SkipCode =
  | "PREFERRED_ONLY"
  | "PROJECT_DELETED"
  | "PROJECT_NOT_ACTIVE"
  | "INVALID_PROJECT"
  | "BIDDER_OWNS_PROJECT"
  | "BIDDER_OUT_OF_RANGE"
  | "BIDDER_NOT_INVITED"
  | "BIDDER_NOT_QUALIFIED"
  | "NDA_NOT_SIGNED"
  | "SKILL_REQUIREMENTS_NOT_MET"
  | "RESTRICTED_FROM_BIDDING_PREMIUM"
  | "RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED";

export type StopCode = "BID_LIMIT_EXCEEDED" | "RESTRICTED_FROM_BIDDING" | "EMAIL_VERIFICATION_REQUIRED" | "MUST_RESPOND_TO_EXISTING_PROJECT_AWARD" | "PERMISSION_DENIED";

export type InvalidBidCode =
  | "BID_AMOUNT_INVALID"
  | "BID_PERIOD_INVALID"
  | "BID_MILESTONE_INVALID"
  | "BID_DESCRIPTION_INVALID_LENGTH"
  | "BID_DESCRIPTION_CONTAINS_EMAIL"
  | "BID_FIELDS_MISSING"
  | "BAD_JSON";

export type BidFailure =
  | { action: "skip"; code: SkipCode }
  | { action: "already_bid" }
  | { action: "too_early"; afterMs: number }
  | { action: "stop_autobid"; code: StopCode; restrict: boolean }
  | { action: "invalid_bid"; code: InvalidBidCode }
  | { action: "token_expired" }
  | { action: "retry"; afterMs: number | null }
  | { action: "unrecognised"; code: string };

export const UNLISTED_NOT_PREFERRED = "ProjectExceptionCodes.UNLISTED_NOT_PREFERRED";
export const PROJECT_DELETED = "ProjectExceptionCodes.PROJECT_DELETED";
export const BID_TOO_EARLY = "ProjectExceptionCodes.BID_TOO_EARLY";
export const DUPLICATE_BID = "ProjectExceptionCodes.DUPLICATE_BID";

/** How long to wait before trying a "too early" bid again. */
export const TOO_EARLY_RETRY_MS = 8_000;

interface Refusal {
  status: number;
  failure: BidFailure;
}

const skip = (status: number, code: SkipCode): Refusal => ({ status, failure: { action: "skip", code } });
const stop = (status: number, code: StopCode, restrict = false): Refusal => ({ status, failure: { action: "stop_autobid", code, restrict } });
const invalid = (status: number, code: InvalidBidCode): Refusal => ({ status, failure: { action: "invalid_bid", code } });

/** Full Freelancer error code to its documented status and what to do. Source: Freelancer docs, Projects // Bids, "Create a Bid". */
const REFUSALS: Readonly<Record<string, Refusal>> = {
  // 403
  [UNLISTED_NOT_PREFERRED]: skip(403, "PREFERRED_ONLY"),
  "ProjectExceptionCodes.BIDDER_NOT_INVITED": skip(403, "BIDDER_NOT_INVITED"),
  "ProjectExceptionCodes.BIDDER_NOT_QUALIFIED": skip(403, "BIDDER_NOT_QUALIFIED"),
  "ProjectExceptionCodes.BIDDER_OUT_OF_RANGE": skip(403, "BIDDER_OUT_OF_RANGE"),
  "ProjectExceptionCodes.NDA_NOT_SIGNED": skip(403, "NDA_NOT_SIGNED"),
  "AuthorisationExceptionCodes.PERMISSION_DENIED": stop(403, "PERMISSION_DENIED"),
  // 400, the project cannot take a bid from this account
  [PROJECT_DELETED]: skip(400, "PROJECT_DELETED"),
  "ProjectExceptionCodes.PROJECT_NOT_ACTIVE": skip(400, "PROJECT_NOT_ACTIVE"),
  "ProjectExceptionCodes.INVALID_PROJECT": skip(400, "INVALID_PROJECT"),
  "ProjectExceptionCodes.BIDDER_OWNS_PROJECT": skip(400, "BIDDER_OWNS_PROJECT"),
  "ProjectExceptionCodes.SKILL_REQUIREMENTS_NOT_MET": skip(400, "SKILL_REQUIREMENTS_NOT_MET"),
  "ProjectExceptionCodes.RESTRICTED_FROM_BIDDING_PREMIUM": skip(400, "RESTRICTED_FROM_BIDDING_PREMIUM"),
  "ProjectExceptionCodes.RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED": skip(400, "RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED"),
  // 400, the account cannot bid
  "ProjectExceptionCodes.BID_LIMIT_EXCEEDED": stop(400, "BID_LIMIT_EXCEEDED"),
  "ProjectExceptionCodes.RESTRICTED_FROM_BIDDING": stop(400, "RESTRICTED_FROM_BIDDING", true),
  "ProjectExceptionCodes.EMAIL_VERIFICATION_REQUIRED": stop(400, "EMAIL_VERIFICATION_REQUIRED"),
  "ProjectExceptionCodes.MUST_RESPOND_TO_EXISTING_PROJECT_AWARD": stop(400, "MUST_RESPOND_TO_EXISTING_PROJECT_AWARD"),
  // 400, what we sent was rejected
  "ProjectExceptionCodes.BID_AMOUNT_INVALID": invalid(400, "BID_AMOUNT_INVALID"),
  "ProjectExceptionCodes.BID_PERIOD_INVALID": invalid(400, "BID_PERIOD_INVALID"),
  "ProjectExceptionCodes.BID_MILESTONE_INVALID": invalid(400, "BID_MILESTONE_INVALID"),
  "ProjectExceptionCodes.BID_DESCRIPTION_INVALID_LENGTH": invalid(400, "BID_DESCRIPTION_INVALID_LENGTH"),
  "ProjectExceptionCodes.BID_DESCRIPTION_CONTAINS_EMAIL": invalid(400, "BID_DESCRIPTION_CONTAINS_EMAIL"),
  "ProjectExceptionCodes.BID_FIELDS_MISSING": invalid(400, "BID_FIELDS_MISSING"),
  "RestExceptionCodes.BAD_JSON": invalid(400, "BAD_JSON"),
  // 409
  [DUPLICATE_BID]: { status: 409, failure: { action: "already_bid" } },
  // Seen live on 2026-11-30 (three times, all on projects that were open and are still open), not in the documentation.
  [BID_TOO_EARLY]: { status: 400, failure: { action: "too_early", afterMs: TOO_EARLY_RETRY_MS } },
};

export function classifyBidError(err: unknown): BidFailure {
  if (err instanceof LocalRateLimitError) return { action: "retry", afterMs: err.retryAfterMs };
  if (!(err instanceof FlnError)) throw err; // a bug, not a Freelancer answer: do not hide it
  const known = err.errorCode ? REFUSALS[err.errorCode] : undefined;
  if (known && err.status === known.status) return known.failure;
  if (err.status === 401) return { action: "token_expired" };
  if (err.retryable) return { action: "retry", afterMs: null };
  return { action: "unrecognised", code: `${err.status ?? "none"}:${err.errorCode ?? "none"}` };
}

/** Plain words for the person, and for the evaluation that records why a project was not bid on. Never internals. */
const MESSAGES: Readonly<Record<SkipCode | StopCode | InvalidBidCode | "DUPLICATE_BID" | "BID_TOO_EARLY", string>> = {
  PREFERRED_ONLY: "Only Preferred Freelancers can bid on this project.",
  PROJECT_DELETED: "Freelancer says this project was removed, so it can no longer be bid on.",
  PROJECT_NOT_ACTIVE: "This project is closed or frozen, so it can no longer be bid on.",
  INVALID_PROJECT: "Freelancer could not find this project.",
  BIDDER_OWNS_PROJECT: "This account owns the project, so it cannot bid on it.",
  BIDDER_OUT_OF_RANGE: "This is a local job: the account must be within range of the job or in the same country to bid.",
  BIDDER_NOT_INVITED: "The project owner accepts bids only from invited freelancers.",
  BIDDER_NOT_QUALIFIED: "The account must pass the project's required exam before it can bid.",
  NDA_NOT_SIGNED: "The account must sign the project's NDA before it can bid.",
  SKILL_REQUIREMENTS_NOT_MET: "The account's skills do not meet this project's requirements.",
  RESTRICTED_FROM_BIDDING_PREMIUM: "This project needs an account with more reviews, a Verified account, or a Plus, Professional or Premier membership.",
  RESTRICTED_FROM_BIDDING_PREMIUM_VERIFIED: "This project needs an account Verified by Freelancer.",
  BID_LIMIT_EXCEEDED: "The account has used all the bids of its Freelancer plan.",
  RESTRICTED_FROM_BIDDING: "Freelancer restricts this account from bidding. Take an exam or verify the payment method on Freelancer.",
  EMAIL_VERIFICATION_REQUIRED: "The account's email address must be verified on Freelancer before it can bid.",
  MUST_RESPOND_TO_EXISTING_PROJECT_AWARD: "The account must respond to its awarded projects on Freelancer before it can bid again.",
  PERMISSION_DENIED: "Freelancer says this token may not place bids for this account. Enter a new token.",
  BID_AMOUNT_INVALID: "Freelancer rejected the bid amount.",
  BID_PERIOD_INVALID: "Freelancer rejected the delivery period.",
  BID_MILESTONE_INVALID: "Freelancer rejected the milestone percentage.",
  BID_DESCRIPTION_INVALID_LENGTH: "Freelancer rejected the length of the proposal.",
  BID_DESCRIPTION_CONTAINS_EMAIL: "Freelancer does not allow email addresses in a proposal. Remove the address from the template.",
  BID_FIELDS_MISSING: "Freelancer says the bid was missing a required field.",
  BAD_JSON: "Freelancer could not read the bid request.",
  DUPLICATE_BID: "The account already has a bid on this project.",
  BID_TOO_EARLY: "Freelancer says it is too early to bid on this project. Try again in a few seconds.",
};

/** What BidPilot itself records when a bid does not go out for a reason that is not a Freelancer answer. */
const OWN_REASONS: Readonly<Record<string, string>> = {
  RETRY: "Freelancer or the network could not be reached, so the bid was not sent. BidPilot tries again.",
  TOKEN_EXPIRED: "Freelancer no longer accepts this account's token. Enter a new token.",
  LIMIT_REACHED: "The autobid limit was reached, so this bid was not sent.",
  KILL_SWITCH: "The kill switch was on, so this bid was not sent.",
  INTERRUPTED: "BidPilot stopped before it recorded the result of this bid, which was probably not sent. The project can be bid on again.",
};

/**
 * Plain words for any code stored on a bid or on one of its attempts (`failureCode` output, BidPilot's own reasons, and the raw
 * `status:code` of a refusal nobody has classified). Null for a code it does not know. Never exposes more than the code itself.
 */
export function describeErrorCode(code: string | null | undefined): string | null {
  if (!code) return null;
  if (Object.hasOwn(MESSAGES, code)) return MESSAGES[code as keyof typeof MESSAGES];
  if (Object.hasOwn(OWN_REASONS, code)) return OWN_REASONS[code] ?? null;
  const raw = code.startsWith("UNRECOGNISED:") ? code.slice("UNRECOGNISED:".length) : /^(\d{3}|none):/.test(code) ? code : null;
  return raw ? `Freelancer refused this bid for a reason BidPilot does not recognise (${raw}).` : null;
}

/** The short, stable name stored on the bid (`bids.error_code`) for a failure. */
export function failureCode(f: BidFailure): string {
  switch (f.action) {
    case "skip":
    case "stop_autobid":
    case "invalid_bid":
      return f.code;
    case "already_bid":
      return "DUPLICATE_BID";
    case "too_early":
      return "BID_TOO_EARLY";
    case "retry":
      return "RETRY";
    case "token_expired":
      return "TOKEN_EXPIRED";
    case "unrecognised":
      return `UNRECOGNISED:${f.code}`;
  }
}

/** A sentence for a failure that has a documented meaning; null for transient and unrecognised ones. */
export function failureMessage(f: BidFailure): string | null {
  switch (f.action) {
    case "skip":
    case "stop_autobid":
    case "invalid_bid":
      return MESSAGES[f.code];
    case "already_bid":
      return MESSAGES.DUPLICATE_BID;
    case "too_early":
      return MESSAGES.BID_TOO_EARLY;
    default:
      return null;
  }
}
