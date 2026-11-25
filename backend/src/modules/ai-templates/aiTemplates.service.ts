import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { NotFoundError, ValidationError } from "../../shared/errors/appError.js";
import { AI_WILDCARDS, buildWizardDraft, type WizardAnswers, type WizardDraft } from "../proposals/index.js";
import type { SkillsService } from "../skills/index.js";
import { assertKnownWildcards } from "../templates/index.js";
import type { AiTemplatesRepository } from "./aiTemplates.repository.js";
import type { AiTemplateInput, AiTemplateSort, AiTemplateView } from "./aiTemplates.types.js";

export class AiTemplatesService {
  constructor(
    private readonly db: Db,
    private readonly repo: AiTemplatesRepository,
    private readonly skills: SkillsService,
  ) {}

  list(accountId: number, opts: { q?: string | undefined; skillId?: number | undefined; sort: AiTemplateSort; order: "asc" | "desc"; page: number; pageSize: number }) {
    return this.repo.list(this.db, accountId, opts);
  }

  /** Which skills have at least one live AI template, for the "fix your AI templates" check. */
  skillIdsWithTemplates(accountId: number): Promise<number[]> {
    return this.repo.skillIdsWithTemplates(this.db, accountId);
  }

  /** Every live AI template written for this skill (PRD section 3.7: pick an AI template matching the chosen skill). */
  async forSkill(accountId: number, skillId: number): Promise<AiTemplateView[]> {
    const { rows } = await this.repo.list(this.db, accountId, { skillId, sort: "createdAt", order: "asc", page: 1, pageSize: 100 });
    return rows;
  }

  async get(accountId: number, id: number): Promise<AiTemplateView> {
    const row = await this.repo.find(this.db, accountId, id);
    if (!row) throw new NotFoundError("AI template not found");
    return row;
  }

  async create(accountId: number, input: AiTemplateInput): Promise<AiTemplateView> {
    await this.validate(accountId, input);
    const id = await withTransaction(this.db, async (tx) => {
      const newId = await this.repo.insert(tx, accountId, { wordCount: input.wordCount, content: input.content, portfolioLinks: input.portfolioLinks });
      await this.repo.replaceSkills(tx, newId, input.skillIds);
      return newId;
    });
    return this.get(accountId, id);
  }

  async update(accountId: number, id: number, input: AiTemplateInput): Promise<AiTemplateView> {
    await this.get(accountId, id);
    await this.validate(accountId, input);
    await withTransaction(this.db, async (tx) => {
      await this.repo.update(tx, id, { wordCount: input.wordCount, content: input.content, portfolioLinks: input.portfolioLinks });
      await this.repo.replaceSkills(tx, id, input.skillIds);
    });
    return this.get(accountId, id);
  }

  /**
   * "Help me set up templates" (PRD FR-051): turns the answers into an AI template draft for the person to review and save
   * through the normal create call. Nothing is stored here. Links belong in the portfolio field, not in the text.
   */
  wizard(answers: WizardAnswers): WizardDraft {
    const draft = buildWizardDraft(answers);
    if (/\bhttps?:\/\//i.test(`${answers.experience} ${answers.closingName ?? ""}`)) {
      throw new ValidationError([{ path: "experience", message: "put links in portfolioLinks, not in the text" }]);
    }
    return draft;
  }

  async remove(accountId: number, id: number): Promise<void> {
    if (!(await this.repo.softDelete(this.db, accountId, id))) throw new NotFoundError("AI template not found");
  }

  private async validate(accountId: number, input: AiTemplateInput): Promise<void> {
    assertKnownWildcards(input.content, AI_WILDCARDS);
    // Portfolio links belong in their own field, not in the prompt text (PRD FR-053).
    if (/\bhttps?:\/\//i.test(input.content)) {
      throw new ValidationError([{ path: "content", message: "put links in portfolioLinks, not in the content" }]);
    }
    await this.skills.requireIncluded(accountId, input.skillIds);
  }
}
