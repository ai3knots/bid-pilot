import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import type { AttemptLimiter } from "../../infra/redis/attemptLimiter.js";
import type { JsonCache } from "../../infra/redis/jsonCache.js";
import { ConflictError, NotFoundError, RateLimitedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AccountsService, ProfileSkill } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { SkillsRepository } from "./skills.repository.js";
import { toSkillView, type CatalogSkill, type SkillView, type SyncSummary } from "./skills.types.js";

/** What searching Freelancer's skill list needs: a cache (one hour) and a per-person throttle. */
export interface SkillCatalogDeps {
  cache: JsonCache;
  limiter: AttemptLimiter;
}

const CATALOG_TTL_SECONDS = 3600;
const CATALOG_MAX_RESULTS = 20;

/** Freelancer answers with a list, or an object keyed by id; anything without a numeric id and a text name is dropped. */
function parseJobs(body: unknown): { id: number; name: string }[] {
  const result = (body as { result?: unknown } | null | undefined)?.result;
  const list = Array.isArray(result) ? result : result && typeof result === "object" ? Object.values(result) : [];
  return (list as { id?: unknown; name?: unknown }[]).filter((j): j is { id: number; name: string } => typeof j?.id === "number" && typeof j?.name === "string").map((j) => ({ id: j.id, name: j.name }));
}

export class SkillsService {
  constructor(
    private readonly db: Db,
    private readonly repo: SkillsRepository,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
    private readonly catalog?: SkillCatalogDeps,
  ) {}

  async list(accountId: number): Promise<SkillView[]> {
    return (await this.repo.list(this.db, accountId)).map(toSkillView);
  }

  /**
   * Makes the account's profile skills match the given list (PRD FR-010, FR-014). New skills arrive included and
   * enabled. Skills the profile no longer has are removed. A skill the user already holds, including one they
   * excluded by hand, keeps its settings, and the profile never overrides an exclusion.
   */
  async applyProfileSkills(accountId: number, incoming: readonly ProfileSkill[]): Promise<SyncSummary> {
    return withTransaction(this.db, async (tx) => {
      const current = await this.repo.list(tx, accountId);
      const bySkillId = new Map(current.map((s) => [s.skillId, s]));
      const incomingIds = new Set(incoming.map((s) => s.id));

      const toAdd = incoming.filter((s) => !bySkillId.has(s.id));
      await this.repo.insertMany(tx, accountId, toAdd.map((s) => ({ skillId: s.id, name: s.name, state: "included" as const, source: "profile" as const })));

      for (const s of incoming) {
        const existing = bySkillId.get(s.id);
        if (existing && existing.name !== s.name) await this.repo.rename(tx, accountId, s.id, s.name);
      }

      const toRemove = current.filter((s) => s.source === "profile" && !incomingIds.has(s.skillId)).map((s) => s.skillId);
      await this.repo.deleteMany(tx, accountId, toRemove);
      if (toRemove.length) await this.repo.compactPriorities(tx, accountId);

      return { added: toAdd.length, removed: toRemove.length, unchanged: incoming.length - toAdd.length, total: incoming.length };
    });
  }

  /** The Sync Skills action: reads the skills from the Freelancer profile (read-only) and applies them. */
  async sync(userId: number, accountId: number): Promise<SyncSummary> {
    const reader = await this.accounts.readerFor(accountId);
    let jobs: unknown;
    try {
      const res = await reader.get<{ result?: { jobs?: unknown } }>("/api/users/0.1/self/", { jobs: true });
      jobs = res.body?.result?.jobs;
    } catch (err) {
      if (err instanceof FlnError) throw new UpstreamError("Could not read skills from Freelancer", { status: err.status, retryable: err.retryable });
      throw err;
    }
    if (!Array.isArray(jobs)) throw new UpstreamError("Freelancer returned no skills for this account");
    const skills = (jobs as { id?: unknown; name?: unknown }[])
      .filter((j): j is { id: number; name: string } => typeof j.id === "number" && typeof j.name === "string")
      .map((j) => ({ id: j.id, name: j.name }));
    const summary = await this.applyProfileSkills(accountId, skills);
    await this.audit.record({ actorUserId: userId, accountId, action: "skills.synced", details: { ...summary } });
    return summary;
  }

  /**
   * Searches Freelancer's list of skills by name, for the "add an excluded skill" type-ahead. Answers are cached for an hour
   * and each person is limited to 30 searches a minute; the call itself has its own small budget, apart from the poller's.
   * The skills the account already has are marked, so the page can grey them out.
   */
  async searchCatalog(userId: number, accountId: number, query: string): Promise<CatalogSkill[]> {
    if (!this.catalog) throw new Error("the skill catalog is not configured");
    const term = query.trim().replace(/\s+/g, " ").toLowerCase();
    const throttle = await this.catalog.limiter.hit("skill-catalog", String(userId), 30, 60);
    if (!throttle.allowed) throw new RateLimitedError("Too many skill searches. Try again shortly.", throttle.retryAfterSeconds);

    let found = await this.catalog.cache.get<{ id: number; name: string }[]>(`skills:${term}`);
    if (!found) {
      const reader = await this.accounts.readerFor(accountId);
      try {
        found = parseJobs((await reader.get("/api/projects/0.1/jobs/search/", { job_names: [term] })).body);
      } catch (err) {
        if (err instanceof LocalRateLimitError) throw new RateLimitedError("BidPilot is close to Freelancer's rate limit. Try again shortly.", Math.ceil(err.retryAfterMs / 1000));
        if (err instanceof FlnError) throw new UpstreamError("Could not search Freelancer's skills", { status: err.status, retryable: err.retryable });
        throw err;
      }
      await this.catalog.cache.set(`skills:${term}`, found, CATALOG_TTL_SECONDS);
    }

    const mine = new Map((await this.repo.list(this.db, accountId)).map((s) => [s.skillId, s.state]));
    return found
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(term)) - Number(!b.name.toLowerCase().startsWith(term)) || a.name.localeCompare(b.name))
      .slice(0, CATALOG_MAX_RESULTS)
      .map((s) => ({ skillId: s.id, name: s.name, inAccount: mine.get(s.id) ?? null }));
  }

  /** Adds a skill by hand. Excluded skills are always manual (FR-011). */
  async add(accountId: number, input: { skillId: number; name: string; state: "included" | "excluded" }): Promise<SkillView> {
    const existing = await this.repo.find(this.db, accountId, input.skillId);
    if (existing) throw new ConflictError("This skill is already in the list");
    await this.repo.insertMany(this.db, accountId, [{ skillId: input.skillId, name: input.name, state: input.state, source: "manual" }]);
    const row = await this.repo.find(this.db, accountId, input.skillId);
    if (!row) throw new Error("skill was not stored");
    return toSkillView(row);
  }

  async update(accountId: number, skillId: number, patch: { enabled?: boolean | undefined; state?: "included" | "excluded" | undefined }): Promise<SkillView> {
    const row = await this.repo.find(this.db, accountId, skillId);
    if (!row) throw new NotFoundError("Skill not found");
    // An excluded skill has no on/off toggle and no priority.
    const becomesExcluded = patch.state === "excluded";
    const updated = await withTransaction(this.db, async (tx) => {
      const result = await this.repo.update(tx, accountId, skillId, { ...patch, ...(becomesExcluded ? { priority: null } : {}) });
      if (becomesExcluded) await this.repo.compactPriorities(tx, accountId);
      return result;
    });
    if (!updated) throw new NotFoundError("Skill not found");
    return toSkillView(updated);
  }

  /**
   * Switches many skills on or off, or includes or excludes them, in one request (the "select all" and "deselect all"
   * buttons). `"all"` means every skill of the account. Excluding a skill drops its priority, as for a single skill.
   */
  async bulkUpdate(actorUserId: number, accountId: number, input: { skillIds: number[] | "all"; enabled?: boolean | undefined; state?: "included" | "excluded" | undefined }): Promise<SkillView[]> {
    const known = new Set((await this.repo.list(this.db, accountId)).map((s) => s.skillId));
    const ids = input.skillIds === "all" ? [...known] : [...new Set(input.skillIds)];
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) throw new ValidationError([{ path: "skillIds", message: `not skills of this account: ${unknown.join(", ")}` }]);
    const becomesExcluded = input.state === "excluded";
    await withTransaction(this.db, async (tx) => {
      await this.repo.updateMany(tx, accountId, ids, { enabled: input.enabled, state: input.state, ...(becomesExcluded ? { priority: null } : {}) });
      if (becomesExcluded) await this.repo.compactPriorities(tx, accountId);
    });
    await this.audit.record({ actorUserId, accountId, action: "skills.bulk_updated", details: { count: ids.length, ...(input.enabled !== undefined ? { enabled: input.enabled } : {}), ...(input.state !== undefined ? { state: input.state } : {}) } });
    return this.list(accountId);
  }

  /** Removes a skill added by hand. Profile skills cannot be deleted; switch them off or exclude them. */
  async remove(accountId: number, skillId: number): Promise<void> {
    const row = await this.repo.find(this.db, accountId, skillId);
    if (!row) throw new NotFoundError("Skill not found");
    if (row.source === "profile") throw new ConflictError("Profile skills come from Freelancer. Switch the skill off or exclude it instead.");
    await withTransaction(this.db, async (tx) => {
      await this.repo.deleteMany(tx, accountId, [skillId]);
      await this.repo.compactPriorities(tx, accountId);
    });
  }

  /** Drag-and-drop order of included skills (FR-017). Ids not listed lose their priority. */
  async setPriority(accountId: number, orderedSkillIds: number[]): Promise<SkillView[]> {
    if (new Set(orderedSkillIds).size !== orderedSkillIds.length) throw new ValidationError([{ path: "skillIds", message: "must not contain duplicates" }]);
    const included = new Set((await this.repo.list(this.db, accountId)).filter((s) => s.state === "included").map((s) => s.skillId));
    const unknown = orderedSkillIds.filter((id) => !included.has(id));
    if (unknown.length) throw new ValidationError([{ path: "skillIds", message: `not included skills of this account: ${unknown.join(", ")}` }]);
    await withTransaction(this.db, (tx) => this.repo.setPriorities(tx, accountId, orderedSkillIds));
    return this.list(accountId);
  }

  /** Reset Priority (FR-017): back to random selection. */
  async resetPriority(accountId: number): Promise<SkillView[]> {
    await withTransaction(this.db, (tx) => this.repo.setPriorities(tx, accountId, []));
    return this.list(accountId);
  }

  /**
   * Used by skill sets, templates and AI templates: every id must be an included skill of the account (PRD FR-021).
   * Returns the skills so callers can store names for display. Throws ValidationError listing unknown ids.
   */
  async requireIncluded(accountId: number, skillIds: readonly number[], field = "skillIds"): Promise<ProfileSkill[]> {
    const included = new Map((await this.repo.list(this.db, accountId)).filter((s) => s.state === "included").map((s) => [s.skillId, s.name]));
    const unknown = skillIds.filter((id) => !included.has(id));
    if (unknown.length) throw new ValidationError([{ path: field, message: `not included skills of this account: ${unknown.join(", ")}` }]);
    return skillIds.map((id) => ({ id, name: included.get(id) ?? "" }));
  }
}
