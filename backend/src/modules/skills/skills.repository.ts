import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { accountSkills } from "./skills.schema.js";
import type { SkillRecord } from "./skills.types.js";

export class SkillsRepository {
  async list(exec: Executor, accountId: number): Promise<SkillRecord[]> {
    return exec
      .select()
      .from(accountSkills)
      .where(eq(accountSkills.accountId, accountId))
      .orderBy(sql`${accountSkills.state} asc`, sql`${accountSkills.priority} asc nulls last`, asc(accountSkills.name));
  }

  async find(exec: Executor, accountId: number, skillId: number): Promise<SkillRecord | null> {
    const [row] = await exec
      .select()
      .from(accountSkills)
      .where(and(eq(accountSkills.accountId, accountId), eq(accountSkills.skillId, skillId)))
      .limit(1);
    return row ?? null;
  }

  async insertMany(exec: Executor, accountId: number, rows: { skillId: number; name: string; state: "included" | "excluded"; source: "profile" | "manual" }[]): Promise<void> {
    if (!rows.length) return;
    await exec.insert(accountSkills).values(rows.map((r) => ({ accountId, ...r }))).onConflictDoNothing();
  }

  async rename(exec: Executor, accountId: number, skillId: number, name: string): Promise<void> {
    await exec.update(accountSkills).set({ name }).where(and(eq(accountSkills.accountId, accountId), eq(accountSkills.skillId, skillId)));
  }

  async deleteMany(exec: Executor, accountId: number, skillIds: number[]): Promise<void> {
    if (!skillIds.length) return;
    await exec.delete(accountSkills).where(and(eq(accountSkills.accountId, accountId), inArray(accountSkills.skillId, skillIds)));
  }

  async update(exec: Executor, accountId: number, skillId: number, patch: { enabled?: boolean | undefined; state?: "included" | "excluded" | undefined; priority?: number | null | undefined }): Promise<SkillRecord | null> {
    const values = compact(patch);
    if (!Object.keys(values).length) return this.find(exec, accountId, skillId);
    const [row] = await exec
      .update(accountSkills)
      .set(values)
      .where(and(eq(accountSkills.accountId, accountId), eq(accountSkills.skillId, skillId)))
      .returning();
    return row ?? null;
  }

  /** One statement for many skills, so "select all" is a single change rather than hundreds. */
  async updateMany(exec: Executor, accountId: number, skillIds: readonly number[], patch: { enabled?: boolean | undefined; state?: "included" | "excluded" | undefined; priority?: number | null | undefined }): Promise<void> {
    const values = compact(patch);
    if (!skillIds.length || !Object.keys(values).length) return;
    await exec.update(accountSkills).set(values).where(and(eq(accountSkills.accountId, accountId), inArray(accountSkills.skillId, [...skillIds])));
  }

  /** Gives the listed included skills priorities 1..n in the given order and clears every other priority. */
  async setPriorities(exec: Executor, accountId: number, orderedSkillIds: number[]): Promise<void> {
    await exec.update(accountSkills).set({ priority: null }).where(and(eq(accountSkills.accountId, accountId), isNotNull(accountSkills.priority)));
    for (const [index, skillId] of orderedSkillIds.entries()) {
      await exec.update(accountSkills).set({ priority: index + 1 }).where(and(eq(accountSkills.accountId, accountId), eq(accountSkills.skillId, skillId)));
    }
  }

  /** Closes gaps left by removed skills so priorities stay 1..n in their existing order. */
  async compactPriorities(exec: Executor, accountId: number): Promise<void> {
    const ranked = await exec
      .select({ skillId: accountSkills.skillId })
      .from(accountSkills)
      .where(and(eq(accountSkills.accountId, accountId), isNotNull(accountSkills.priority)))
      .orderBy(asc(accountSkills.priority), asc(accountSkills.skillId));
    await this.setPriorities(exec, accountId, ranked.map((r) => r.skillId));
  }
}
