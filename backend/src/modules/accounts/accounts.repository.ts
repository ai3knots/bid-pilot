import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { autobidSettings } from "../autobid/autobid.schema.js";
import { accountTokens } from "./accountTokens.schema.js";
import { freelancerAccounts } from "./accounts.schema.js";
import type { AccountRecord, TokenRecord } from "./accounts.types.js";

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

  /** Accounts that may currently be bid from: status "active" and a token that is not revoked or expired. */
  async listWithUsableToken(exec: Executor, now: Date): Promise<AccountRecord[]> {
    const rows = await exec
      .select({ account: freelancerAccounts })
      .from(freelancerAccounts)
      .innerJoin(accountTokens, and(eq(accountTokens.accountId, freelancerAccounts.id), isNull(accountTokens.revokedAt)))
      .where(and(eq(freelancerAccounts.status, "active"), sql`${accountTokens.expiresAt} > ${now.toISOString()}::timestamptz`))
      .orderBy(asc(freelancerAccounts.id));
    return rows.map((r) => r.account);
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
}
