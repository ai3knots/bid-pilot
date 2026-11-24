import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import { ConflictError, NotFoundError } from "../../shared/errors/appError.js";
import type { SkillsService } from "../skills/index.js";
import type { SkillSetsRepository } from "./skillSets.repository.js";
import type { SkillSetSort, SkillSetView } from "./skillSets.types.js";

export interface SkillSetInput {
  name: string;
  skillIds: number[];
}

export class SkillSetsService {
  constructor(
    private readonly db: Db,
    private readonly repo: SkillSetsRepository,
    private readonly skills: SkillsService,
  ) {}

  list(accountId: number, opts: { q?: string | undefined; sort: SkillSetSort; order: "asc" | "desc"; page: number; pageSize: number }) {
    return this.repo.list(this.db, accountId, opts);
  }

  async get(accountId: number, id: number): Promise<SkillSetView> {
    const row = await this.repo.findById(this.db, accountId, id);
    if (!row) throw new NotFoundError("Skill set not found");
    return row;
  }

  /** Members must be included skills of the account (PRD FR-021). */
  async create(accountId: number, input: SkillSetInput): Promise<SkillSetView> {
    const skills = await this.skills.requireIncluded(accountId, input.skillIds);
    try {
      const id = await withTransaction(this.db, async (tx) => {
        const newId = await this.repo.insert(tx, accountId, input.name);
        await this.repo.replaceItems(tx, newId, skills);
        return newId;
      });
      return this.get(accountId, id);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A skill set with this name already exists");
      throw err;
    }
  }

  async update(accountId: number, id: number, input: SkillSetInput): Promise<SkillSetView> {
    await this.get(accountId, id);
    const skills = await this.skills.requireIncluded(accountId, input.skillIds);
    try {
      await withTransaction(this.db, async (tx) => {
        await this.repo.rename(tx, id, input.name);
        await this.repo.replaceItems(tx, id, skills);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A skill set with this name already exists");
      throw err;
    }
    return this.get(accountId, id);
  }

  async remove(accountId: number, id: number): Promise<void> {
    if (!(await this.repo.softDelete(this.db, accountId, id))) throw new NotFoundError("Skill set not found");
  }
}
