import { and, desc, eq, inArray, isNull, lt, notLike, or, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { withinRange, type DateRange } from "../../infra/db/dateRange.js";
import { IMPORTANT_ACTIONS } from "./audit.catalog.js";
import { auditLog } from "./audit.schema.js";
import type { AuditEntry } from "./audit.types.js";

export type AuditRow = typeof auditLog.$inferSelect;

export interface ActivityQuery {
  accountId: number;
  userId: number;
  range: DateRange;
  importance?: "important" | "other" | undefined;
  after?: { createdAt: Date; id: number } | undefined;
  limit: number;
}

/** The entries the Important tab shows: the always-important actions, and turning autobid on or off (other autobid changes are not). */
const importantEntry = (): SQL =>
  or(inArray(auditLog.action, [...IMPORTANT_ACTIONS]), and(eq(auditLog.action, "autobid.updated"), sql`${auditLog.details}->>'change' in ('turned_on', 'turned_off')`)) as SQL;

export class AuditRepository {
  async insert(exec: Executor, entry: AuditEntry): Promise<void> {
    await exec.insert(auditLog).values({
      actorUserId: entry.actorUserId ?? null,
      accountId: entry.accountId ?? null,
      action: entry.action,
      details: entry.details ?? {},
    });
  }

  /**
   * One account's entries, newest first, for a stretch of calendar dates: what happened to the account, plus what the person
   * did that belongs to no account (signing in and out). Bids have their own page and are left out.
   */
  async listActivity(exec: Executor, q: ActivityQuery): Promise<AuditRow[]> {
    const conditions: (SQL | undefined)[] = [
      or(eq(auditLog.accountId, q.accountId), and(isNull(auditLog.accountId), eq(auditLog.actorUserId, q.userId))),
      withinRange(auditLog.createdAt, q.range),
      notLike(auditLog.action, "bid.%"),
      q.importance === "important" ? importantEntry() : q.importance === "other" ? sql`not (${importantEntry()})` : undefined,
      q.after ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${q.after.createdAt.toISOString()}::timestamptz, ${q.after.id})` : undefined,
    ];
    return exec
      .select()
      .from(auditLog)
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(q.limit + 1);
  }

  async deleteCreatedBefore(exec: Executor, before: Date): Promise<number> {
    const deleted = await exec.delete(auditLog).where(lt(auditLog.createdAt, before)).returning({ id: auditLog.id });
    return deleted.length;
  }
}
