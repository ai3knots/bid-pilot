import type { Executor } from "../../infra/db/client.js";
import { auditLog } from "./audit.schema.js";
import type { AuditEntry } from "./audit.types.js";

export class AuditRepository {
  async insert(exec: Executor, entry: AuditEntry): Promise<void> {
    await exec.insert(auditLog).values({
      actorUserId: entry.actorUserId ?? null,
      accountId: entry.accountId ?? null,
      action: entry.action,
      details: entry.details ?? {},
    });
  }
}
