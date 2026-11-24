import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { likePattern } from "../../shared/http/pagination.js";
import { skillSetItems, skillSets } from "./skillSets.schema.js";
import type { SkillSetSort, SkillSetView } from "./skillSets.types.js";

type SetRow = typeof skillSets.$inferSelect;

export class SkillSetsRepository {
  async list(
    exec: Executor,
    accountId: number,
    opts: { q?: string | undefined; sort: SkillSetSort; order: "asc" | "desc"; page: number; pageSize: number },
  ): Promise<{ rows: SkillSetView[]; total: number }> {
    const where = and(
      eq(skillSets.accountId, accountId),
      isNull(skillSets.deletedAt),
      opts.q ? sql`${skillSets.name} ilike ${likePattern(opts.q)} escape '\\'` : undefined,
    );
    const column = opts.sort === "name" ? sql`lower(${skillSets.name})` : skillSets.createdAt;
    const [{ total } = { total: 0 }] = await exec.select({ total: sql<number>`count(*)::int` }).from(skillSets).where(where);
    const sets = await exec
      .select()
      .from(skillSets)
      .where(where)
      .orderBy(opts.order === "asc" ? asc(column) : desc(column), asc(skillSets.id))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    return { rows: await this.attachItems(exec, sets), total };
  }

  async findById(exec: Executor, accountId: number, id: number): Promise<SkillSetView | null> {
    const [row] = await exec
      .select()
      .from(skillSets)
      .where(and(eq(skillSets.id, id), eq(skillSets.accountId, accountId), isNull(skillSets.deletedAt)))
      .limit(1);
    if (!row) return null;
    return (await this.attachItems(exec, [row]))[0] ?? null;
  }

  async insert(exec: Executor, accountId: number, name: string): Promise<number> {
    const [row] = await exec.insert(skillSets).values({ accountId, name }).returning({ id: skillSets.id });
    if (!row) throw new Error("insert returned no row");
    return row.id;
  }

  async rename(exec: Executor, id: number, name: string): Promise<void> {
    await exec.update(skillSets).set({ name }).where(eq(skillSets.id, id));
  }

  async replaceItems(exec: Executor, id: number, skills: readonly { id: number; name: string }[]): Promise<void> {
    await exec.delete(skillSetItems).where(eq(skillSetItems.skillSetId, id));
    if (skills.length) await exec.insert(skillSetItems).values(skills.map((s) => ({ skillSetId: id, skillId: s.id, name: s.name })));
  }

  async softDelete(exec: Executor, accountId: number, id: number): Promise<boolean> {
    const rows = await exec
      .update(skillSets)
      .set({ deletedAt: new Date() })
      .where(and(eq(skillSets.id, id), eq(skillSets.accountId, accountId), isNull(skillSets.deletedAt)))
      .returning({ id: skillSets.id });
    return rows.length > 0;
  }

  private async attachItems(exec: Executor, sets: SetRow[]): Promise<SkillSetView[]> {
    const items = sets.length
      ? await exec.select().from(skillSetItems).where(inArray(skillSetItems.skillSetId, sets.map((s) => s.id))).orderBy(asc(skillSetItems.name))
      : [];
    return sets.map((s) => ({
      id: s.id,
      name: s.name,
      skills: items.filter((i) => i.skillSetId === s.id).map((i) => ({ skillId: i.skillId, name: i.name })),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
  }
}
