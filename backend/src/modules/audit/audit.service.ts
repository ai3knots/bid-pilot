import type { Db, Executor } from "../../infra/db/client.js";
import type { Logger } from "../../infra/logging/logger.js";
import type { AuditRepository } from "./audit.repository.js";
import type { AuditEntry } from "./audit.types.js";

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
  ) {}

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
}
