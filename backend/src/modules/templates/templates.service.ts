import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import type { Rng } from "../../shared/domain/random.js";
import { ConflictError, NotFoundError, PreconditionFailedError, ValidationError } from "../../shared/errors/appError.js";
import { BASIC_WILDCARDS, assembleProposal, findWildcards } from "../proposals/index.js";
import type { SkillsService } from "../skills/index.js";
import type { TemplatesRepository } from "./templates.repository.js";
import { DEFAULT_CATEGORIES, toCategoryView, type CategoryView, type TemplateSort, type TemplateView } from "./templates.types.js";

export interface TemplateInput {
  categoryId: number;
  content: string;
  skillIds: number[];
}

/** Rejects {{placeholders}} that are not supported wildcards, so a typo is caught when saving rather than when bidding. */
export function assertKnownWildcards(content: string, allowed: readonly string[], field = "content"): void {
  const bad = [...new Set(findWildcards(content).filter((k) => !allowed.includes(k)))];
  if (bad.length) throw new ValidationError([{ path: field, message: `unknown or unsupported wildcard(s): ${bad.map((k) => `{{${k}}}`).join(", ")}` }]);
}

export class TemplatesService {
  constructor(
    private readonly db: Db,
    private readonly repo: TemplatesRepository,
    private readonly skills: SkillsService,
  ) {}

  // ---- categories --------------------------------------------------------------------------------------------

  async listCategories(accountId: number): Promise<CategoryView[]> {
    return (await this.repo.listCategories(this.db, accountId)).map(toCategoryView);
  }

  async createCategory(accountId: number, input: { name: string; includeInEveryBid: boolean }): Promise<CategoryView> {
    try {
      return toCategoryView(await this.repo.insertCategory(this.db, accountId, input));
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A category with this name already exists");
      throw err;
    }
  }

  /** Ensures the suggested categories (PRD FR-031) exist; no-op when the account already has any. */
  async createDefaultCategories(accountId: number): Promise<CategoryView[]> {
    const existing = await this.repo.listCategories(this.db, accountId);
    if (existing.length) return existing.map(toCategoryView);
    await withTransaction(this.db, async (tx) => {
      for (const name of DEFAULT_CATEGORIES) await this.repo.insertCategory(tx, accountId, { name, includeInEveryBid: true });
    });
    return this.listCategories(accountId);
  }

  async updateCategory(accountId: number, id: number, patch: { name?: string | undefined; includeInEveryBid?: boolean | undefined }): Promise<CategoryView> {
    try {
      const row = await this.repo.updateCategory(this.db, accountId, id, patch);
      if (!row) throw new NotFoundError("Category not found");
      return toCategoryView(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A category with this name already exists");
      throw err;
    }
  }

  /** Move Up or Move Down (FR-033): swaps the category with its neighbour. Moving past either end changes nothing. */
  async moveCategory(accountId: number, id: number, direction: "up" | "down"): Promise<CategoryView[]> {
    const categories = await this.repo.listCategories(this.db, accountId);
    const index = categories.findIndex((c) => c.id === id);
    if (index === -1) throw new NotFoundError("Category not found");
    const target = direction === "up" ? index - 1 : index + 1;
    if (target >= 0 && target < categories.length) {
      const order = categories.map((c) => c.id);
      [order[index], order[target]] = [order[target] as number, order[index] as number];
      await withTransaction(this.db, (tx) => this.repo.setCategoryOrder(tx, accountId, order));
    }
    return this.listCategories(accountId);
  }

  /** Deletes a category and, with it, its templates. Priorities of the rest are closed up. */
  async deleteCategory(accountId: number, id: number): Promise<void> {
    await withTransaction(this.db, async (tx) => {
      if (!(await this.repo.deleteCategory(tx, accountId, id))) throw new NotFoundError("Category not found");
      await this.repo.setCategoryOrder(tx, accountId, (await this.repo.listCategories(tx, accountId)).map((c) => c.id));
    });
  }

  /**
   * What a bid would read like for one skill, from the account's templates, with no project: the Preview on the templates
   * page. The project is a made-up sample (its title and country are returned so nobody takes the text for a real bid),
   * the client's name has no source so the owner wildcards read "there", and nothing is stored. Each call may pick other
   * templates, like Generate Random Bid.
   */
  async preview(accountId: number, skillId: number, rng: Rng = Math.random) {
    const [skill] = await this.skills.requireIncluded(accountId, [skillId], "skillId");
    const [assembly, accountSkills] = await Promise.all([this.assemblyData(accountId), this.skills.list(accountId)]);
    const sample = { projectTitle: "Sample project", country: "United States" };
    const result = assembleProposal({
      categories: assembly.categories,
      templates: assembly.templates,
      projectSkills: [{ id: skillId, name: skill?.name ?? "" }],
      accountSkills: accountSkills.map((s) => ({ id: s.skillId, name: s.name, state: s.state, enabled: s.enabled, priority: s.priority })),
      context: sample,
      rng,
      skillId,
    });
    if (!result.ok) throw new PreconditionFailedError(`No template is written for this skill: ${result.detail}`, { code: "NO_MATCHING_TEMPLATE" });
    return { text: result.text, skill: { id: result.skill.id, name: result.skill.name }, templateIds: result.paragraphs.map((p) => p.templateId), unresolved: result.unresolved, sample };
  }

  /** Which skills have at least one live template, for the "fix your templates" check. */
  skillIdsWithTemplates(accountId: number): Promise<number[]> {
    return this.repo.skillIdsWithTemplates(this.db, accountId);
  }

  /** Everything the proposal assembler needs: the account's categories and all live templates with their skills. */
  async assemblyData(accountId: number): Promise<{ categories: CategoryView[]; templates: TemplateView[] }> {
    const [categories, templates] = await Promise.all([this.listCategories(accountId), this.repo.allForAssembly(this.db, accountId)]);
    return { categories, templates };
  }

  // ---- templates ---------------------------------------------------------------------------------------------

  listTemplates(accountId: number, opts: { q?: string | undefined; categoryId?: number | undefined; skillId?: number | undefined; sort: TemplateSort; order: "asc" | "desc"; page: number; pageSize: number }) {
    return this.repo.listTemplates(this.db, accountId, opts);
  }

  async getTemplate(accountId: number, id: number): Promise<TemplateView> {
    const row = await this.repo.findTemplate(this.db, accountId, id);
    if (!row) throw new NotFoundError("Template not found");
    return row;
  }

  async createTemplate(accountId: number, input: TemplateInput): Promise<TemplateView> {
    await this.validate(accountId, input);
    const id = await withTransaction(this.db, async (tx) => {
      const newId = await this.repo.insertTemplate(tx, accountId, { categoryId: input.categoryId, content: input.content });
      await this.repo.replaceTemplateSkills(tx, newId, input.skillIds);
      return newId;
    });
    return this.getTemplate(accountId, id);
  }

  async updateTemplate(accountId: number, id: number, input: TemplateInput): Promise<TemplateView> {
    await this.getTemplate(accountId, id);
    await this.validate(accountId, input);
    await withTransaction(this.db, async (tx) => {
      await this.repo.updateTemplate(tx, id, { categoryId: input.categoryId, content: input.content });
      await this.repo.replaceTemplateSkills(tx, id, input.skillIds);
    });
    return this.getTemplate(accountId, id);
  }

  async deleteTemplate(accountId: number, id: number): Promise<void> {
    if (!(await this.repo.softDeleteTemplate(this.db, accountId, id))) throw new NotFoundError("Template not found");
  }

  private async validate(accountId: number, input: TemplateInput): Promise<void> {
    if (!(await this.repo.findCategory(this.db, accountId, input.categoryId))) {
      throw new ValidationError([{ path: "categoryId", message: "category not found" }]);
    }
    assertKnownWildcards(input.content, BASIC_WILDCARDS);
    await this.skills.requireIncluded(accountId, input.skillIds);
  }
}
