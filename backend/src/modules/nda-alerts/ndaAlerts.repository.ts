import { and, asc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { ndaAlerts } from "./ndaAlerts.schema.js";
import type { DueAlert, NewAlert } from "./ndaAlerts.types.js";

export class NdaAlertsRepository {
  /** Queues the alerts of projects not alerted before, and says how many that was. */
  async enqueue(exec: Executor, alerts: readonly NewAlert[]): Promise<number> {
    if (!alerts.length) return 0;
    const rows = await exec
      .insert(ndaAlerts)
      .values(alerts.map((a) => ({ freelancerProjectId: a.freelancerProjectId, subject: a.subject, body: a.body, nextAttemptAt: a.now, createdAt: a.now })))
      .onConflictDoNothing({ target: ndaAlerts.freelancerProjectId })
      .returning({ id: ndaAlerts.id });
    return rows.length;
  }

  /**
   * Takes due alerts to send: counts the try and puts each out of reach until `leaseUntil` in one statement, so two copies
   * running at once never send the same one.
   */
  async claim(exec: Executor, now: Date, leaseUntil: Date, limit: number): Promise<DueAlert[]> {
    const due = exec
      .select({ id: ndaAlerts.id })
      .from(ndaAlerts)
      .where(and(eq(ndaAlerts.status, "pending"), lte(ndaAlerts.nextAttemptAt, now)))
      .orderBy(asc(ndaAlerts.id))
      .limit(limit)
      .for("update", { skipLocked: true });
    const rows = await exec
      .update(ndaAlerts)
      .set({ attempts: sql`${ndaAlerts.attempts} + 1`, nextAttemptAt: leaseUntil })
      .where(inArray(ndaAlerts.id, due))
      .returning({ id: ndaAlerts.id, freelancerProjectId: ndaAlerts.freelancerProjectId, subject: ndaAlerts.subject, body: ndaAlerts.body, attempts: ndaAlerts.attempts });
    return rows.sort((a, b) => a.id - b.id);
  }

  async markSent(exec: Executor, id: number, at: Date): Promise<void> {
    await exec.update(ndaAlerts).set({ status: "sent", sentAt: at, lastError: null }).where(eq(ndaAlerts.id, id));
  }

  /** `retryAt` null means no further try: the alert is given up. */
  async markFailed(exec: Executor, id: number, error: string, retryAt: Date | null): Promise<void> {
    await exec
      .update(ndaAlerts)
      .set(retryAt ? { status: "pending", lastError: error, nextAttemptAt: retryAt } : { status: "failed", lastError: error })
      .where(eq(ndaAlerts.id, id));
  }

  async deleteCreatedBefore(exec: Executor, before: Date): Promise<number> {
    return (await exec.delete(ndaAlerts).where(lt(ndaAlerts.createdAt, before)).returning({ id: ndaAlerts.id })).length;
  }
}
