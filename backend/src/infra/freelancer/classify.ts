import { LocalRateLimitError } from "./rateLimited.js";
import { FlnError } from "./reader.js";

/**
 * What to do about a failed bid, decided from what Freelancer said. Only behaviour that was observed is recognised:
 *   403 ProjectExceptionCodes.UNLISTED_NOT_PREFERRED  Preferred-only project (seen live): skip it, not a failure.
 *   400 ProjectExceptionCodes.PROJECT_DELETED         The project was removed after it was posted (seen live 2026-11-27, two
 *                                                     minutes after posting): nothing to bid on, so skip it, not a failure.
 *   401                                             the token no longer works.
 *   429, 5xx, network, our own budget                 transient: try again later.
 * The early-bid and low-quality-bid restrictions have never been observed, so their error codes are unknown. Anything
 * else is "unrecognised", which the orchestrator treats as a reason to stop and to pause the account if it repeats:
 * failing closed protects the account from a restriction we cannot yet recognise.
 */
export type BidFailure =
  | { action: "skip"; code: "PREFERRED_ONLY" | "PROJECT_DELETED" }
  | { action: "token_expired" }
  | { action: "retry"; afterMs: number | null }
  | { action: "unrecognised"; code: string };

export const UNLISTED_NOT_PREFERRED = "ProjectExceptionCodes.UNLISTED_NOT_PREFERRED";
export const PROJECT_DELETED = "ProjectExceptionCodes.PROJECT_DELETED";

export function classifyBidError(err: unknown): BidFailure {
  if (err instanceof LocalRateLimitError) return { action: "retry", afterMs: err.retryAfterMs };
  if (!(err instanceof FlnError)) throw err; // a bug, not a Freelancer answer: do not hide it
  if (err.status === 403 && err.errorCode === UNLISTED_NOT_PREFERRED) return { action: "skip", code: "PREFERRED_ONLY" };
  if (err.status === 400 && err.errorCode === PROJECT_DELETED) return { action: "skip", code: "PROJECT_DELETED" };
  if (err.status === 401) return { action: "token_expired" };
  if (err.retryable) return { action: "retry", afterMs: null };
  return { action: "unrecognised", code: `${err.status ?? "none"}:${err.errorCode ?? "none"}` };
}
