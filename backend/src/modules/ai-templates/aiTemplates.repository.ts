import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { likePattern } from "../../shared/http/pagination.js";
import { aiTemplateSkills, aiTemplates } from "./aiTemplates.schema.js";
import type { AiTemplateSort, AiTemplateView } from "./aiTemplates.types.js";

type Row = typeof aiTemplates.$inferSelect;

export class AiTemplatesRepository {
  /** The ids of every skill that at least one live AI template of the account is written for. */
  async skillIdsWithTemplates(exec: Executor, accountId: number): Promise<number[]> {
    const rows = await exec
      .selectDistinct({ skillId: aiTemplateSkills.skillId })
      .from(aiTemplateSkills)
      .innerJoin(aiTemplates, eq(aiTemplates.id, aiTemplateSkills.aiTemplateId))
      .where(and(eq(aiTemplates.accountId, accountId), isNull(aiTemplates.deletedAt)));
    return rows.map((r) => r.skillId);
  }

  async list(
    exec: Executor,
    accountId: number,
    opts: { q?: string | undefined; skillId?: number | undefined; sort: AiTemplateSort; order: "asc" | "desc"; page: number; pageSize: number },
  ): Promise<{ rows: AiTemplateView[]; total: number }> {
    const where = and(
      eq(aiTemplates.accountId, accountId),
      isNull(aiTemplates.deletedAt),
      opts.q ? sql`${aiTemplates.content} ilike ${likePattern(opts.q)} escape '\\'` : undefined,
      opts.skillId ? sql`exists (select 1 from ${aiTemplateSkills} s where s.ai_template_id = ${aiTemplates.id} and s.skill_id = ${opts.skillId})` : undefined,
    );
    const [{ total } = { total: 0 }] = await exec.select({ total: sql<number>`count(*)::int` }).from(aiTemplates).where(where);
    const column = opts.sort === "wordCount" ? aiTemplates.wordCount : aiTemplates.createdAt;
    const rows = await exec
      .select()
      .from(aiTemplates)
      .where(where)
      .orderBy(opts.order === "asc" ? asc(column) : desc(column), asc(aiTemplates.id))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    return { rows: await this.withSkills(exec, rows), total };
  }

  async find(exec: Executor, accountId: number, id: number): Promise<AiTemplateView | null> {
    const [row] = await exec
      .select()
      .from(aiTemplates)
      .where(and(eq(aiTemplates.id, id), eq(aiTemplates.accountId, accountId), isNull(aiTemplates.deletedAt)))
      .limit(1);
    return row ? ((await this.withSkills(exec, [row]))[0] ?? null) : null;
  }

  async insert(exec: Executor, accountId: number, values: { wordCount: number; content: string; portfolioLinks: string[] }): Promise<number> {
    const [row] = await exec.insert(aiTemplates).values({ accountId, ...values }).returning({ id: aiTemplates.id });
    if (!row) throw new Error("insert returned no row");
    return row.id;
  }

  async update(exec: Executor, id: number, values: { wordCount: number; content: string; portfolioLinks: string[] }): Promise<void> {
    await exec.update(aiTemplates).set(values).where(eq(aiTemplates.id, id));
  }

  async replaceSkills(exec: Executor, id: number, skillIds: readonly number[]): Promise<void> {
    await exec.delete(aiTemplateSkills).where(eq(aiTemplateSkills.aiTemplateId, id));
    if (skillIds.length) await exec.insert(aiTemplateSkills).values(skillIds.map((skillId) => ({ aiTemplateId: id, skillId })));
  }

  async softDelete(exec: Executor, accountId: number, id: number): Promise<boolean> {
    const rows = await exec
      .update(aiTemplates)
      .set({ deletedAt: new Date() })
      .where(and(eq(aiTemplates.id, id), eq(aiTemplates.accountId, accountId), isNull(aiTemplates.deletedAt)))
      .returning({ id: aiTemplates.id });
    return rows.length > 0;
  }

  private async withSkills(exec: Executor, rows: Row[]): Promise<AiTemplateView[]> {
    const skills = rows.length ? await exec.select().from(aiTemplateSkills).where(inArray(aiTemplateSkills.aiTemplateId, rows.map((r) => r.id))) : [];
    return rows.map((r) => ({
      id: r.id,
      wordCount: r.wordCount,
      content: r.content,
      portfolioLinks: r.portfolioLinks,
      skillIds: skills.filter((s) => s.aiTemplateId === r.id).map((s) => s.skillId).sort((a, b) => a - b),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }
}
