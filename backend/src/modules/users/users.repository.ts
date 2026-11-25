import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import type { UserRecord } from "./users.types.js";
import { users } from "./users.schema.js";

export class UsersRepository {
  async findByEmail(exec: Executor, email: string): Promise<UserRecord | null> {
    const [row] = await exec.select().from(users).where(sql`lower(${users.email}) = lower(${email})`).limit(1);
    return row ?? null;
  }

  async findById(exec: Executor, id: number): Promise<UserRecord | null> {
    const [row] = await exec.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async insert(exec: Executor, values: { email: string; passwordHash: string; role: "admin" | "operator" }): Promise<UserRecord> {
    const [row] = await exec.insert(users).values(values).returning();
    if (!row) throw new Error("insert returned no row");
    return row;
  }

  /** Starts (or restarts) setup: stores the sealed secret and clears anything left over from an earlier one. */
  async setPendingTotp(exec: Executor, id: number, sealedSecret: string): Promise<void> {
    await exec.update(users).set({ totpSecret: sealedSecret, totpEnabledAt: null, totpLastStep: null, recoveryCodesHash: [] }).where(eq(users.id, id));
  }

  /** Turns two-factor sign-in on for a user with a pending secret. Returns false if there was nothing pending. */
  async enableTotp(exec: Executor, id: number, lastStep: number, recoveryCodesHash: string[]): Promise<boolean> {
    const rows = await exec
      .update(users)
      .set({ totpEnabledAt: new Date(), totpLastStep: lastStep, recoveryCodesHash })
      .where(and(eq(users.id, id), isNull(users.totpEnabledAt), isNotNull(users.totpSecret)))
      .returning({ id: users.id });
    return rows.length > 0;
  }

  /**
   * Records that a code for this step was used, in one statement: of two requests carrying the same code at the same moment,
   * exactly one gets true. This is what stops a code being replayed.
   */
  async advanceTotpStep(exec: Executor, id: number, step: number): Promise<boolean> {
    const rows = await exec
      .update(users)
      .set({ totpLastStep: step })
      .where(and(eq(users.id, id), sql`(${users.totpLastStep} is null or ${users.totpLastStep} < ${step})`))
      .returning({ id: users.id });
    return rows.length > 0;
  }

  /** Uses up a recovery code, in one statement: it works once, even if two requests try it at the same moment. */
  async consumeRecoveryCode(exec: Executor, id: number, hash: string): Promise<boolean> {
    const rows = await exec
      .update(users)
      .set({ recoveryCodesHash: sql`array_remove(${users.recoveryCodesHash}, ${hash})` })
      .where(and(eq(users.id, id), sql`${hash} = any(${users.recoveryCodesHash})`))
      .returning({ id: users.id });
    return rows.length > 0;
  }

  async clearTotp(exec: Executor, id: number): Promise<void> {
    await exec.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryCodesHash: [] }).where(eq(users.id, id));
  }

  async setPasswordHash(exec: Executor, id: number, passwordHash: string): Promise<void> {
    await exec.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
}
