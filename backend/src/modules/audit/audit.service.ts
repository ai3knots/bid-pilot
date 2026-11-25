import type { Db, Executor } from "../../infra/db/client.js";
import type { Logger } from "../../infra/logging/logger.js";
import { monthIn, monthRange } from "../../shared/domain/timezone.js";
import { decodeKeyset, encodeKeyset } from "../../shared/http/cursor.js";
import { describeAction } from "./audit.catalog.js";
import type { AuditRepository } from "./audit.repository.js";
import type { ActivityPage, AuditEntry } from "./audit.types.js";

/**
 * Append-only record of automation and security-relevant actions. Pass the caller's transaction as `exec` to make
 * the entry atomic with the change it describes; without one the entry is written on its own and a failure to write
 * it is logged, never allowed to break the user's action.
 */
export class AuditService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuditRepository,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * The Activity page: what happened on an account in a month (this month in `tz` when none is given), newest first, worded for
   * people. Failed logins belong to no person and bids have their own page, so neither appears.
   */
  async activity(userId: number, accountId: number, q: { month?: string | undefined; tz: string; importance?: "important" | "other" | undefined; limit: number; cursor?: string | undefined }): Promise<ActivityPage> {
    const month = q.month ?? monthIn(q.tz, this.now());
    const after = q.cursor ? decodeKeyset(q.cursor) : undefined;
    const rows = await this.repo.listActivity(this.db, { accountId, userId, range: { ...monthRange(month), tz: q.tz }, importance: q.importance, after: after ? { createdAt: after.at, id: after.id } : undefined, limit: q.limit });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      month,
      items: page.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), action: r.action, ...describeAction(r.action, r.details), details: r.details })),
      nextCursor: rows.length > q.limit && last ? encodeKeyset(last.createdAt, last.id) : null,
    };
  }

  async record(entry: AuditEntry, exec?: Executor): Promise<void> {
    if (exec) {
      await this.repo.insert(exec, entry);
      return;
    }
    try {
      await this.repo.insert(this.db, entry);
    } catch (err) {
      this.logger.error({ err, action: entry.action }, "failed to write audit entry");
    }
  }

  purge(retentionDays: number, now: Date = this.now()): Promise<number> {
    return this.repo.deleteCreatedBefore(this.db, new Date(now.getTime() - retentionDays * 86_400_000));
  }
}
