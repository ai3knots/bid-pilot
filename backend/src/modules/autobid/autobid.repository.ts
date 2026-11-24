import { and, eq, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { autobidSettings } from "./autobid.schema.js";
import type { AutobidRecord } from "./autobid.types.js";

export type AutobidPatch = Partial<Pick<AutobidRecord, "enabled" | "delaySeconds" | "intervalSeconds" | "timeLimitMinutes" | "timeLimitUntil" | "bidsLimit" | "bidsPlaced" | "stoppedReason">>;

export class AutobidRepository {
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
