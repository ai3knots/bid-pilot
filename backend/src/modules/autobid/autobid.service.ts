import type { Db } from "../../infra/db/client.js";
import { PreconditionFailedError } from "../../shared/errors/appError.js";
import type { AccountRecord } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { AutobidPatch, AutobidRepository } from "./autobid.repository.js";
import { autobidSummary } from "./autobid.summary.js";
import type { AutobidRecord, AutobidUpdate, AutobidView } from "./autobid.types.js";

export class AutobidService {
  private readonly now: () => Date;
  constructor(
    private readonly db: Db,
    private readonly repo: AutobidRepository,
    private readonly audit: AuditService,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  async get(accountId: number): Promise<AutobidView> {
    return this.view(await this.repo.getOrCreate(this.db, accountId));
  }

  /**
   * Updates the settings (PRD FR-070 to FR-079). A time limit or bids limit that is sent starts afresh, even if it
   * equals the current one (FR-079): the clock restarts and the placed-bids counter returns to zero. Sending `null`
   * removes the limit; leaving a field out keeps it (FR-076). Nothing places a bid yet, and real bids stay off
   * while BIDS_LIVE is false, so these settings only prepare Phase 3.
   */
  async update(actorUserId: number, account: AccountRecord, input: AutobidUpdate): Promise<AutobidView> {
    const current = await this.repo.getOrCreate(this.db, account.id);
    const now = this.now();
    const patch: AutobidPatch = {};

    if (input.delaySeconds !== undefined) patch.delaySeconds = input.delaySeconds;
    if (input.intervalSeconds !== undefined) patch.intervalSeconds = input.intervalSeconds;
    if (input.timeLimitMinutes !== undefined) {
      patch.timeLimitMinutes = input.timeLimitMinutes;
      patch.timeLimitUntil = input.timeLimitMinutes === null ? null : new Date(now.getTime() + input.timeLimitMinutes * 60_000);
    }
    if (input.bidsLimit !== undefined) {
      patch.bidsLimit = input.bidsLimit;
      patch.bidsPlaced = 0;
    }

    if (input.enabled === true) {
      if (account.status !== "active") {
        throw new PreconditionFailedError(`The account is ${account.status.replace("_", " ")}. Resolve that before turning autobidding on.`, { code: "ACCOUNT_NOT_ACTIVE" });
      }
      const merged = { ...current, ...patch };
      if (merged.timeLimitUntil && merged.timeLimitUntil.getTime() <= now.getTime()) {
        throw new PreconditionFailedError("The time limit has already passed. Choose a new limit or No time limit.", { code: "TIME_LIMIT_PASSED" });
      }
      if (merged.bidsLimit !== null && merged.bidsPlaced >= merged.bidsLimit) {
        throw new PreconditionFailedError("The bids limit has been reached. Choose a new limit or No bids limit.", { code: "BIDS_LIMIT_REACHED" });
      }
      patch.enabled = true;
      patch.stoppedReason = null;
    } else if (input.enabled === false) {
      patch.enabled = false;
    }

    const updated = await this.repo.update(this.db, account.id, patch);
    await this.audit.record({ actorUserId, accountId: account.id, action: "autobid.updated", details: { fields: Object.keys(input).filter((k) => input[k as keyof AutobidUpdate] !== undefined), enabled: updated.enabled } });
    return this.view(updated);
  }

  // ---- used by the orchestrator (the system acting, not a logged-in user) ---------------------------------------

  /** Counts a bid placed by autobid. Returns false when the bids limit was already reached (the bid must then not be sent). */
  async countPlaced(accountId: number): Promise<{ counted: boolean; limitReached: boolean }> {
    const row = await this.repo.incrementPlaced(this.db, accountId);
    if (!row) return { counted: false, limitReached: true };
    const limitReached = row.bidsLimit !== null && row.bidsPlaced >= row.bidsLimit;
    if (limitReached) await this.stop(accountId, "bids limit reached");
    return { counted: true, limitReached };
  }

  /** Gives a slot back when a counted bid turned out not to be sent (it was refused, or interrupted). */
  async refundPlaced(accountId: number): Promise<void> {
    await this.repo.decrementPlaced(this.db, accountId);
  }

  /** Turns autobidding off and says why (PRD FR-074, FR-075, FR-077: the first limit reached stops it). */
  async stop(accountId: number, reason: string): Promise<void> {
    // The settings row is created on first read, so an account that never opened the page has none yet.
    await this.repo.getOrCreate(this.db, accountId);
    await this.repo.update(this.db, accountId, { enabled: false, stoppedReason: reason });
    await this.audit.record({ accountId, action: "autobid.stopped", details: { reason } });
  }

  /** Flips autobidding off for every account whose time limit has passed. Returns how many. */
  async expireTimeLimits(): Promise<number> {
    const ids = await this.repo.disableExpired(this.db, this.now());
    for (const accountId of ids) await this.audit.record({ accountId, action: "autobid.stopped", details: { reason: "time limit reached" } });
    return ids.length;
  }

  private view(r: AutobidRecord): AutobidView {
    const summary = autobidSummary(r, this.now());
    return {
      enabled: r.enabled,
      delaySeconds: r.delaySeconds,
      intervalSeconds: r.intervalSeconds,
      timeLimitMinutes: r.timeLimitMinutes,
      timeLimitUntil: r.timeLimitUntil?.toISOString() ?? null,
      bidsLimit: r.bidsLimit,
      bidsPlaced: r.bidsPlaced,
      stoppedReason: r.stoppedReason,
      summary: summary.text,
      remainingMinutes: summary.remainingMinutes,
      remainingBids: summary.remainingBids,
    };
  }
}
