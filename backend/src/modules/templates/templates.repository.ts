import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { likePattern } from "../../shared/http/pagination.js";
import { templateCategories, templateSkills, templates } from "./templates.schema.js";
import type { CategoryRecord, TemplateSort, TemplateView } from "./templates.types.js";

export class TemplatesRepository {
  /** The ids of every skill that at least one live template of the account is written for. */
  async skillIdsWithTemplates(exec: Executor, accountId: number): Promise<number[]> {
    const rows = await exec
      .selectDistinct({ skillId: templateSkills.skillId })
      .from(templateSkills)
      .innerJoin(templates, eq(templates.id, templateSkills.templateId))
      .where(and(eq(templates.accountId, accountId), isNull(templates.deletedAt)));
    return rows.map((r) => r.skillId);
  }

  // ---- categories --------------------------------------------------------------------------------------------

  async listCategories(exec: Executor, accountId: number): Promise<CategoryRecord[]> {
    return exec.select().from(templateCategories).where(eq(templateCategories.accountId, accountId)).orderBy(asc(templateCategories.priority), asc(templateCategories.id));
  }

  async findCategory(exec: Executor, accountId: number, id: number): Promise<CategoryRecord | null> {
    const [row] = await exec
      .select()
      .from(templateCategories)
      .where(and(eq(templateCategories.id, id), eq(templateCategories.accountId, accountId)))
      .limit(1);
    return row ?? null;
  }

  /** New categories go to the lowest priority, i.e. the end of the proposal (PRD FR-034). */
  async insertCategory(exec: Executor, accountId: number, values: { name: string; includeInEveryBid: boolean }): Promise<CategoryRecord> {
    const [{ next } = { next: 1 }] = await exec
      .select({ next: sql<number>`coalesce(max(${templateCategories.priority}), 0)::int + 1` })
      .from(templateCategories)
      .where(eq(templateCategories.accountId, accountId));
    const [row] = await exec.insert(templateCategories).values({ accountId, priority: next, ...values }).returning();
    if (!row) throw new Error("insert returned no row");
    return row;
  }

  async updateCategory(exec: Executor, accountId: number, id: number, patch: { name?: string | undefined; includeInEveryBid?: boolean | undefined }): Promise<CategoryRecord | null> {
    const values = compact(patch);
    if (!Object.keys(values).length) return this.findCategory(exec, accountId, id);
    const [row] = await exec
      .update(templateCategories)
      .set(values)
      .where(and(eq(templateCategories.id, id), eq(templateCategories.accountId, accountId)))
      .returning();
    return row ?? null;
  }

  async deleteCategory(exec: Executor, accountId: number, id: number): Promise<boolean> {
    const rows = await exec
      .delete(templateCategories)
      .where(and(eq(templateCategories.id, id), eq(templateCategories.accountId, accountId)))
      .returning({ id: templateCategories.id });
    return rows.length > 0;
  }

  /** Rewrites priorities to 1..n in the given order. */
  async setCategoryOrder(exec: Executor, accountId: number, orderedIds: number[]): Promise<void> {
    for (const [index, id] of orderedIds.entries()) {
      await exec
        .update(templateCategories)
        .set({ priority: index + 1 })
        .where(and(eq(templateCategories.id, id), eq(templateCategories.accountId, accountId)));
    }
  }

  // ---- templates ---------------------------------------------------------------------------------------------

  async listTemplates(
    exec: Executor,
    accountId: number,
    opts: { q?: string | undefined; categoryId?: number | undefined; skillId?: number | undefined; sort: TemplateSort; order: "asc" | "desc"; page: number; pageSize: number },
  ): Promise<{ rows: TemplateView[]; total: number }> {
    const where = and(
      eq(templates.accountId, accountId),
      isNull(templates.deletedAt),
      opts.categoryId ? eq(templates.categoryId, opts.categoryId) : undefined,
      opts.q ? sql`${templates.content} ilike ${likePattern(opts.q)} escape '\\'` : undefined,
      opts.skillId ? sql`exists (select 1 from ${templateSkills} ts where ts.template_id = ${templates.id} and ts.skill_id = ${opts.skillId})` : undefined,
    );
    const [{ total } = { total: 0 }] = await exec.select({ total: sql<number>`count(*)::int` }).from(templates).where(where);
    const direction = opts.order === "asc" ? asc : desc;
    const ordering =
      opts.sort === "category"
        ? [direction(sql`(select priority from template_categories c where c.id = ${templates.categoryId})`), asc(templates.id)]
        : [direction(templates.createdAt), asc(templates.id)];
    const rows = await exec
      .select()
      .from(templates)
      .where(where)
      .orderBy(...ordering)
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    return { rows: await this.withSkills(exec, rows), total };
  }

  async findTemplate(exec: Executor, accountId: number, id: number): Promise<TemplateView | null> {
    const [row] = await exec
      .select()
      .from(templates)
      .where(and(eq(templates.id, id), eq(templates.accountId, accountId), isNull(templates.deletedAt)))
      .limit(1);
    return row ? ((await this.withSkills(exec, [row]))[0] ?? null) : null;
  }

  async insertTemplate(exec: Executor, accountId: number, values: { categoryId: number; content: string }): Promise<number> {
    const [row] = await exec.insert(templates).values({ accountId, ...values }).returning({ id: templates.id });
    if (!row) throw new Error("insert returned no row");
    return row.id;
  }

  async updateTemplate(exec: Executor, id: number, values: { categoryId: number; content: string }): Promise<void> {
    await exec.update(templates).set(values).where(eq(templates.id, id));
  }

  async replaceTemplateSkills(exec: Executor, id: number, skillIds: readonly number[]): Promise<void> {
    await exec.delete(templateSkills).where(eq(templateSkills.templateId, id));
    if (skillIds.length) await exec.insert(templateSkills).values(skillIds.map((skillId) => ({ templateId: id, skillId })));
  }

  async softDeleteTemplate(exec: Executor, accountId: number, id: number): Promise<boolean> {
    const rows = await exec
      .update(templates)
      .set({ deletedAt: new Date() })
      .where(and(eq(templates.id, id), eq(templates.accountId, accountId), isNull(templates.deletedAt)))
      .returning({ id: templates.id });
    return rows.length > 0;
  }

  /** All live templates with their skills, for proposal assembly. */
  async allForAssembly(exec: Executor, accountId: number): Promise<TemplateView[]> {
    const rows = await exec.select().from(templates).where(and(eq(templates.accountId, accountId), isNull(templates.deletedAt)));
    return this.withSkills(exec, rows);
  }

  private async withSkills(exec: Executor, rows: (typeof templates.$inferSelect)[]): Promise<TemplateView[]> {
    const skills = rows.length ? await exec.select().from(templateSkills).where(inArray(templateSkills.templateId, rows.map((r) => r.id))) : [];
    return rows.map((r) => ({
      id: r.id,
      categoryId: r.categoryId,
      content: r.content,
      skillIds: skills.filter((s) => s.templateId === r.id).map((s) => s.skillId).sort((a, b) => a - b),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }
}
