import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { autobidSettings } from "../autobid/autobid.schema.js";
import { users } from "../users/users.schema.js";
import { accountTokens } from "./accountTokens.schema.js";
import { accountStanding, freelancerAccounts } from "./accounts.schema.js";
import type { AccountRecord, AccountStanding, TokenRecord } from "./accounts.types.js";

export interface AccountPatch {
  label?: string | undefined;
  status?: AccountRecord["status"] | undefined;
  executionMode?: AccountRecord["executionMode"] | undefined;
  bidAllowancePerMonth?: number | null | undefined;
  allowanceResetDay?: number | undefined;
  pausedReason?: string | null | undefined;
  showExcludedSkillsInSearch?: boolean | undefined;
}

export class AccountsRepository {
  /** Whether autobidding is on for the account (false when it never opened the autobid page, so has no settings row yet). */
  async autobidEnabled(exec: Executor, accountId: number): Promise<boolean> {
    const [row] = await exec.select({ enabled: autobidSettings.enabled }).from(autobidSettings).where(eq(autobidSettings.accountId, accountId)).limit(1);
    return row?.enabled ?? false;
  }

  async listByUser(exec: Executor, userId: number): Promise<AccountRecord[]> {
    return exec.select().from(freelancerAccounts).where(eq(freelancerAccounts.userId, userId)).orderBy(asc(freelancerAccounts.id));
  }

  /**
   * Accounts that may currently be bid from: status "active", a token that is not revoked or expired, and an owner who is
   * not disabled (checked here as well as by pausing the account when the owner is disabled, so neither alone can be missed).
   */
  async listWithUsableToken(exec: Executor, now: Date): Promise<AccountRecord[]> {
    const rows = await exec
      .select({ account: freelancerAccounts })
      .from(freelancerAccounts)
      .innerJoin(accountTokens, and(eq(accountTokens.accountId, freelancerAccounts.id), isNull(accountTokens.revokedAt)))
      .innerJoin(users, eq(users.id, freelancerAccounts.userId))
      .where(and(eq(freelancerAccounts.status, "active"), isNull(users.disabledAt), sql`${accountTokens.expiresAt} > ${now.toISOString()}::timestamptz`))
      .orderBy(asc(freelancerAccounts.id));
    return rows.map((r) => r.account);
  }

  /** Every account with its owner's email, for the administrator's overview. */
  async listAllWithOwner(exec: Executor): Promise<{ account: AccountRecord; ownerEmail: string }[]> {
    return exec
      .select({ account: freelancerAccounts, ownerEmail: users.email })
      .from(freelancerAccounts)
      .innerJoin(users, eq(users.id, freelancerAccounts.userId))
      .orderBy(asc(freelancerAccounts.id));
  }

  /** Pauses the user's active accounts and returns their ids. Accounts that are already stopped for another reason are left alone. */
  async pauseActiveOfUser(exec: Executor, userId: number, reason: string): Promise<number[]> {
    const rows = await exec
      .update(freelancerAccounts)
      .set({ status: "paused", pausedReason: reason })
      .where(and(eq(freelancerAccounts.userId, userId), eq(freelancerAccounts.status, "active")))
      .returning({ id: freelancerAccounts.id });
    return rows.map((r) => r.id);
  }

  /** Resumes only the accounts that were paused for exactly this reason, so a pause the person chose themselves stays. */
  async resumePausedOfUser(exec: Executor, userId: number, reason: string): Promise<number[]> {
    const rows = await exec
      .update(freelancerAccounts)
      .set({ status: "active", pausedReason: null })
      .where(and(eq(freelancerAccounts.userId, userId), eq(freelancerAccounts.status, "paused"), eq(freelancerAccounts.pausedReason, reason)))
      .returning({ id: freelancerAccounts.id });
    return rows.map((r) => r.id);
  }

  async findById(exec: Executor, id: number): Promise<AccountRecord | null> {
    const [row] = await exec.select().from(freelancerAccounts).where(eq(freelancerAccounts.id, id)).limit(1);
    return row ?? null;
  }

  async findByFreelancerUserId(exec: Executor, freelancerUserId: number): Promise<AccountRecord | null> {
    const [row] = await exec.select().from(freelancerAccounts).where(eq(freelancerAccounts.freelancerUserId, freelancerUserId)).limit(1);
    return row ?? null;
  }

  async insert(exec: Executor, values: { userId: number; freelancerUserId: number; label: string; status: AccountRecord["status"] }): Promise<AccountRecord> {
    const [row] = await exec.insert(freelancerAccounts).values(values).returning();
    if (!row) throw new Error("insert returned no row");
    return row;
  }

  async update(exec: Executor, id: number, patch: AccountPatch): Promise<AccountRecord | null> {
    const values = compact(patch);
    if (Object.keys(values).length === 0) return this.findById(exec, id);
    const [row] = await exec.update(freelancerAccounts).set(values).where(eq(freelancerAccounts.id, id)).returning();
    return row ?? null;
  }

  async activeToken(exec: Executor, accountId: number): Promise<TokenRecord | null> {
    const [row] = await exec
      .select()
      .from(accountTokens)
      .where(and(eq(accountTokens.accountId, accountId), isNull(accountTokens.revokedAt)))
      .limit(1);
    return row ?? null;
  }

  async revokeActiveTokens(exec: Executor, accountId: number): Promise<void> {
    await exec
      .update(accountTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(accountTokens.accountId, accountId), isNull(accountTokens.revokedAt)));
  }

  async insertToken(
    exec: Executor,
    values: { accountId: number; ciphertext: string; iv: string; authTag: string; keyId: string; kind: "personal" | "oauth"; expiresAt: Date },
  ): Promise<void> {
    await exec.insert(accountTokens).values(values);
  }

  async getStanding(exec: Executor, accountId: number): Promise<AccountStanding | null> {
    const [row] = await exec.select().from(accountStanding).where(eq(accountStanding.accountId, accountId)).limit(1);
    return row ?? null;
  }

  /** Replaces the account's standing with what Freelancer just reported. */
  async upsertStanding(exec: Executor, values: AccountStanding): Promise<void> {
    const set = { bidsRemaining: values.bidsRemaining, bidLimit: values.bidLimit, membership: values.membership, limitedAccount: values.limitedAccount, sanctions: values.sanctions, syncedAt: values.syncedAt };
    await exec.insert(accountStanding).values(values).onConflictDoUpdate({ target: accountStanding.accountId, set });
  }
}
