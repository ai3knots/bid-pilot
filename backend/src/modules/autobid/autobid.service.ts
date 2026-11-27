import type { Db } from "../../infra/db/client.js";
import { NotFoundError, PreconditionFailedError } from "../../shared/errors/appError.js";
import type { AccountRecord } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { AutobidPatch, AutobidRepository, ScheduleRecord } from "./autobid.repository.js";
import { describeSchedule, isDue } from "./autobid.schedules.js";
import { autobidSummary } from "./autobid.summary.js";
import type { AutobidRecord, AutobidUpdate, AutobidView, ScheduleInput, ScheduleRunSummary, ScheduleView } from "./autobid.types.js";

/** No account needs more than a handful; the cap only stops a runaway client. */
const MAX_SCHEDULES_PER_ACCOUNT = 50;

const toScheduleView = (s: ScheduleRecord): ScheduleView => ({
  id: s.id,
  days: s.days,
  startTime: s.startTime,
  timezone: s.timezone,
  stopAfterHours: s.stopAfterHours,
  stopAfterBids: s.stopAfterBids,
  enabled: s.enabled,
  lastFiredOn: s.lastFiredOn,
  description: describeSchedule(s),
});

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
   * When autobidding was last turned on, or null when it is off or predates this record. Autobid only bids on projects that
   * first reached BidPilot after this moment. Internal to the bidding pipeline, so it is not part of the API view.
   */
  async enabledSince(accountId: number): Promise<Date | null> {
    const row = await this.repo.getOrCreate(this.db, accountId);
    return row.enabled ? row.enabledAt : null;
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
      if (!current.enabled) patch.enabledAt = now; // turning it on starts a new session; saving while it is already on does not
    } else if (input.enabled === false) {
      patch.enabled = false;
    }

    const updated = await this.repo.update(this.db, account.id, patch);
    await this.audit.record({ actorUserId, accountId: account.id, action: "autobid.updated", details: { fields: Object.keys(input).filter((k) => input[k as keyof AutobidUpdate] !== undefined), enabled: updated.enabled, change: updated.enabled && !current.enabled ? "turned_on" : !updated.enabled && current.enabled ? "turned_off" : "settings" } });
    return this.view(updated);
  }

  // ---- schedules (a weekly time to start autobidding by itself) -----------------------------------------------

  async listSchedules(accountId: number): Promise<ScheduleView[]> {
    return (await this.repo.listSchedules(this.db, accountId)).map(toScheduleView);
  }

  async createSchedule(actorUserId: number, accountId: number, input: ScheduleInput): Promise<ScheduleView> {
    if ((await this.repo.countSchedules(this.db, accountId)) >= MAX_SCHEDULES_PER_ACCOUNT) {
      throw new PreconditionFailedError(`An account can have at most ${MAX_SCHEDULES_PER_ACCOUNT} schedules.`, { code: "TOO_MANY_SCHEDULES" });
    }
    const row = await this.repo.insertSchedule(this.db, accountId, input);
    await this.audit.record({ actorUserId, accountId, action: "autobid_schedule.created", details: { id: row.id } });
    return toScheduleView(row);
  }

  async updateSchedule(actorUserId: number, accountId: number, id: number, input: ScheduleInput): Promise<ScheduleView> {
    const row = await this.repo.updateSchedule(this.db, accountId, id, input);
    if (!row) throw new NotFoundError("Schedule not found");
    await this.audit.record({ actorUserId, accountId, action: "autobid_schedule.updated", details: { id } });
    return toScheduleView(row);
  }

  async deleteSchedule(actorUserId: number, accountId: number, id: number): Promise<void> {
    if (!(await this.repo.deleteSchedule(this.db, accountId, id))) throw new NotFoundError("Schedule not found");
    await this.audit.record({ actorUserId, accountId, action: "autobid_schedule.deleted", details: { id } });
  }

  /**
   * One pass over every schedule (the ops worker runs it each minute). A schedule that is due starts autobidding with its own
   * limits, once a day: the start is claimed with one statement, so two passes or two workers cannot both start it. It never
   * takes over a session that is already running, and an account that cannot bid right now (paused, token expired) is left
   * unclaimed, so a later pass inside the catch-up window can still start it. The kill switch is not consulted here: it is
   * checked again for every bid, as always.
   */
  async runDueSchedules(usable: ReadonlyMap<number, AccountRecord>): Promise<ScheduleRunSummary> {
    const now = this.now();
    const summary: ScheduleRunSummary = { started: 0, skipped: 0, waiting: 0, startedElsewhere: 0 };
    for (const schedule of await this.repo.listEnabledSchedules(this.db)) {
      const decision = isDue(schedule, now);
      if (!decision.due) continue;
      if (!usable.has(schedule.accountId)) {
        summary.waiting++;
        continue;
      }
      if (!(await this.repo.claimSchedule(this.db, schedule.id, decision.localDate))) {
        summary.startedElsewhere++;
        continue;
      }
      const current = await this.repo.getOrCreate(this.db, schedule.accountId);
      if (current.enabled) {
        await this.audit.record({ accountId: schedule.accountId, action: "autobid.scheduled_skipped", details: { scheduleId: schedule.id, reason: "autobidding was already on" } });
        summary.skipped++;
        continue;
      }
      const hours = schedule.stopAfterHours;
      await this.repo.update(this.db, schedule.accountId, {
        enabled: true,
        enabledAt: now,
        stoppedReason: null,
        timeLimitMinutes: hours === null ? null : hours * 60,
        timeLimitUntil: hours === null ? null : new Date(now.getTime() + hours * 3_600_000),
        bidsLimit: schedule.stopAfterBids,
        bidsPlaced: 0,
      });
      await this.audit.record({ accountId: schedule.accountId, action: "autobid.scheduled_started", details: { scheduleId: schedule.id, stopAfterHours: hours, stopAfterBids: schedule.stopAfterBids } });
      summary.started++;
    }
    return summary;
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
