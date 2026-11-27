import { and, asc, eq, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { autobidSchedules, autobidSettings } from "./autobid.schema.js";
import type { AutobidRecord, ScheduleInput } from "./autobid.types.js";

export type ScheduleRecord = Omit<typeof autobidSchedules.$inferSelect, "startTime"> & { startTime: string };

/** Postgres returns a time as "07:00:00"; the API and the rules use "07:00". */
const toRecord = (r: typeof autobidSchedules.$inferSelect): ScheduleRecord => ({ ...r, startTime: r.startTime.slice(0, 5) });

const valuesOf = (s: ScheduleInput) => ({ days: s.days, startTime: s.startTime, timezone: s.timezone, stopAfterHours: s.stopAfterHours, stopAfterBids: s.stopAfterBids, enabled: s.enabled });

export type AutobidPatch = Partial<Pick<AutobidRecord, "enabled" | "enabledAt" | "delaySeconds" | "intervalSeconds" | "timeLimitMinutes" | "timeLimitUntil" | "bidsLimit" | "bidsPlaced" | "stoppedReason">>;

export class AutobidRepository {
  // ---- schedules ---------------------------------------------------------------------------------------------

  async listSchedules(exec: Executor, accountId: number): Promise<ScheduleRecord[]> {
    return (await exec.select().from(autobidSchedules).where(eq(autobidSchedules.accountId, accountId)).orderBy(asc(autobidSchedules.startTime), asc(autobidSchedules.id))).map(toRecord);
  }

  async countSchedules(exec: Executor, accountId: number): Promise<number> {
    const [row] = await exec.select({ n: sql<number>`count(*)::int` }).from(autobidSchedules).where(eq(autobidSchedules.accountId, accountId));
    return row?.n ?? 0;
  }

  async insertSchedule(exec: Executor, accountId: number, s: ScheduleInput): Promise<ScheduleRecord> {
    const [row] = await exec.insert(autobidSchedules).values({ accountId, ...valuesOf(s) }).returning();
    if (!row) throw new Error("schedule was not stored");
    return toRecord(row);
  }

  async updateSchedule(exec: Executor, accountId: number, id: number, s: ScheduleInput): Promise<ScheduleRecord | null> {
    // A changed schedule may start again today if its new time has not come yet, so `lastFiredOn` is cleared.
    const [row] = await exec.update(autobidSchedules).set({ ...valuesOf(s), lastFiredOn: null }).where(and(eq(autobidSchedules.accountId, accountId), eq(autobidSchedules.id, id))).returning();
    return row ? toRecord(row) : null;
  }

  async deleteSchedule(exec: Executor, accountId: number, id: number): Promise<boolean> {
    const rows = await exec.delete(autobidSchedules).where(and(eq(autobidSchedules.accountId, accountId), eq(autobidSchedules.id, id))).returning({ id: autobidSchedules.id });
    return rows.length > 0;
  }

  async listEnabledSchedules(exec: Executor): Promise<ScheduleRecord[]> {
    return (await exec.select().from(autobidSchedules).where(eq(autobidSchedules.enabled, true))).map(toRecord);
  }

  /**
   * Takes today's start of a schedule, in one statement: of any number of workers or passes that notice a schedule at the
   * same moment, exactly one gets `true`. This is what makes a schedule start once a day.
   */
  async claimSchedule(exec: Executor, id: number, localDate: string): Promise<boolean> {
    const rows = await exec
      .update(autobidSchedules)
      .set({ lastFiredOn: localDate })
      .where(and(eq(autobidSchedules.id, id), eq(autobidSchedules.enabled, true), sql`${autobidSchedules.lastFiredOn} is distinct from ${localDate}::date`))
      .returning({ id: autobidSchedules.id });
    return rows.length > 0;
  }

  // ---- settings ----------------------------------------------------------------------------------------------
  /** Settings are created with defaults the first time they are read. */
  async getOrCreate(exec: Executor, accountId: number): Promise<AutobidRecord> {
    await exec.insert(autobidSettings).values({ accountId }).onConflictDoNothing();
    const [row] = await exec.select().from(autobidSettings).where(eq(autobidSettings.accountId, accountId)).limit(1);
    if (!row) throw new Error("autobid settings were not created");
    return row;
  }

  /**
   * Counts one more autobid-placed bid, but only while the limit is not yet reached, in a single statement so two
   * workers can never both take the last slot (PRD FR-075, FR-078). Returns null when the limit was already reached.
   */
  async incrementPlaced(exec: Executor, accountId: number): Promise<AutobidRecord | null> {
    const [row] = await exec
      .update(autobidSettings)
      .set({ bidsPlaced: sql`${autobidSettings.bidsPlaced} + 1` })
      .where(and(eq(autobidSettings.accountId, accountId), sql`(${autobidSettings.bidsLimit} is null or ${autobidSettings.bidsPlaced} < ${autobidSettings.bidsLimit})`))
      .returning();
    return row ?? null;
  }

  async decrementPlaced(exec: Executor, accountId: number): Promise<void> {
    await exec
      .update(autobidSettings)
      .set({ bidsPlaced: sql`${autobidSettings.bidsPlaced} - 1` })
      .where(and(eq(autobidSettings.accountId, accountId), sql`${autobidSettings.bidsPlaced} > 0`));
  }

  /** Turns autobidding off for accounts whose time limit has passed. Returns their ids. */
  async disableExpired(exec: Executor, now: Date): Promise<number[]> {
    const rows = await exec
      .update(autobidSettings)
      .set({ enabled: false, stoppedReason: "time limit reached" })
      .where(and(eq(autobidSettings.enabled, true), sql`${autobidSettings.timeLimitUntil} is not null and ${autobidSettings.timeLimitUntil} <= ${now.toISOString()}::timestamptz`))
      .returning({ accountId: autobidSettings.accountId });
    return rows.map((r) => r.accountId);
  }

  async update(exec: Executor, accountId: number, patch: AutobidPatch): Promise<AutobidRecord> {
    const values = compact(patch);
    if (!Object.keys(values).length) return this.getOrCreate(exec, accountId);
    const [row] = await exec.update(autobidSettings).set(values).where(eq(autobidSettings.accountId, accountId)).returning();
    if (!row) throw new Error("autobid settings not found");
    return row;
  }
}
