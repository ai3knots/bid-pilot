import type { Db } from "../../infra/db/client.js";
import type { AccountsService } from "../accounts/index.js";
import type { FiltersService } from "../filters/index.js";
import type { ClientFacts, ProjectFacts } from "../projects/index.js";
import type { SkillsService } from "../skills/index.js";
import type { MatchingRepository } from "./matching.repository.js";
import { evaluateStage1, evaluateStage2 } from "./matching.rules.js";
// (the rules are pure; this service only adds the database and the other modules around them)
import { REASON, type EvaluationRow, type MatchProfile, type Reason } from "./matching.types.js";

export interface Stage1Summary {
  /** New evaluation rows written (one per project and account). */
  evaluated: number;
  /** Of those, how many still wait for the client's details. */
  pending: number;
}

export class MatchingService {
  constructor(
    private readonly db: Db,
    private readonly repo: MatchingRepository,
    private readonly accounts: AccountsService,
    private readonly skills: SkillsService,
    private readonly filters: FiltersService,
  ) {}

  /**
   * The accounts to evaluate projects for: active, with a usable token and at least one skill that is included and
   * switched on. Read fresh on every poll, so a settings change takes effect on the next cycle.
   */
  async loadProfiles(): Promise<MatchProfile[]> {
    const profiles: MatchProfile[] = [];
    for (const account of await this.accounts.listActive()) {
      const profile = await this.profileFor(account.id);
      if (profile) profiles.push(profile);
    }
    return profiles;
  }

  /**
   * One account's skills and filters as they are right now, or null if it has no skill that is included and on. `kind` picks
   * the filter set: "bid" decides whether a project is eligible at all, "ai" whether an eligible project gets an AI bid
   * rather than a template bid (PRD FR-120).
   */
  async profileFor(accountId: number, kind: "bid" | "ai" = "bid"): Promise<MatchProfile | null> {
    const skills = await this.skills.list(accountId);
    const included = new Set(skills.filter((s) => s.state === "included" && s.enabled).map((s) => s.skillId));
    if (!included.size) return null;
    return {
      accountId,
      includedSkillIds: included,
      excludedSkillIds: new Set(skills.filter((s) => s.state === "excluded").map((s) => s.skillId)),
      filters: await this.filters.effective(accountId, kind),
    };
  }

  /**
   * Runs both stages again with the account's settings as they are now. Autobid waits (the bid delay), and settings
   * can change during the wait, so the orchestrator re-checks just before bidding rather than trusting the old decision.
   */
  async recheck(accountId: number, project: ProjectFacts, client: ClientFacts | null, now: Date, kind: "bid" | "ai" = "bid"): Promise<Reason[]> {
    const profile = await this.profileFor(accountId, kind);
    if (!profile) return [{ code: REASON.NO_MATCHING_SKILL, message: "the account has no skill that is included and switched on" }];
    // The age limit applies to detection, not to the bid delay, so it is not re-checked here.
    const stage1 = evaluateStage1(project, profile, now, Number.MAX_SAFE_INTEGER);
    const stage2 = evaluateStage2(client, profile);
    return [...stage1.reasons, ...stage2.reasons];
  }

  findById(id: number): Promise<EvaluationRow | null> {
    return this.repo.findById(this.db, id);
  }

  setBidState(id: number, state: "none" | "scheduled" | "done" | "failed", scheduledFor: Date | null = null): Promise<void> {
    return this.repo.setBidState(this.db, id, state, scheduledFor);
  }

  overrideSkip(id: number, reasons: Reason[]): Promise<void> {
    return this.repo.overrideSkip(this.db, id, reasons);
  }

  dueForBidding(postedSince: Date) {
    return this.repo.dueForBidding(this.db, postedSince);
  }

  /** Every skill id any profile cares about: the union the poller searches for. */
  static searchSkillIds(profiles: readonly MatchProfile[]): number[] {
    return [...new Set(profiles.flatMap((p) => [...p.includedSkillIds]))].sort((a, b) => a - b);
  }

  /**
   * Stage 1 for freshly stored projects: a project that fails is skipped for good with its reasons; one that passes
   * becomes `pending` until its client details arrive. Stale projects are never evaluated.
   */
  async stage1(newProjects: readonly ProjectFacts[], profiles: readonly MatchProfile[], now: Date, maxAgeSeconds: number): Promise<Stage1Summary> {
    const rows = newProjects
      .filter((p) => !p.stale)
      .flatMap((project) =>
        profiles.map((profile) => {
          const r = evaluateStage1(project, profile, now, maxAgeSeconds);
          return { accountId: profile.accountId, projectId: project.id, decision: r.pass ? ("pending" as const) : ("skip" as const), stage: 1 as const, reasons: r.reasons };
        }),
      );
    const inserted = await this.repo.insertMany(this.db, rows);
    return { evaluated: inserted.length, pending: inserted.filter((r) => r.decision === "pending").length };
  }

  /**
   * Projects still waiting for details. Those that waited longer than the age limit are closed first: a project that old
   * is no longer worth a bid, and keeping them would make every poll retry them forever.
   */
  async pendingProjects(now: Date, maxAgeSeconds: number, limit: number): Promise<{ projectId: number; freelancerProjectId: number }[]> {
    const all = await this.repo.pendingProjects(this.db, limit);
    const cutoff = now.getTime() - maxAgeSeconds * 1000;
    const expired = all.filter((p) => p.postedAt.getTime() < cutoff).map((p) => p.projectId);
    await this.repo.expirePending(this.db, expired, { code: REASON.EXPIRED_BEFORE_DETAILS, message: "the client's details could not be fetched before the project got too old" });
    return all.filter((p) => p.postedAt.getTime() >= cutoff);
  }

  /** Stage 2 for one project: decides every pending evaluation of it. Returns the decisions made. */
  async stage2(projectId: number, client: ClientFacts | null, profiles: readonly MatchProfile[]): Promise<EvaluationRow[]> {
    const byAccount = new Map(profiles.map((p) => [p.accountId, p]));
    const decided: EvaluationRow[] = [];
    for (const evaluation of await this.repo.pendingForProject(this.db, projectId)) {
      const profile = byAccount.get(evaluation.accountId);
      // The account stopped being active (or lost its skills) since stage 1: do not decide for it; the next poll expires it.
      if (!profile) continue;
      const result = evaluateStage2(client, profile);
      const decision = result.pass ? ("would_bid" as const) : ("skip" as const);
      await this.repo.decide(this.db, evaluation.id, { decision, reasons: result.reasons });
      decided.push({ ...evaluation, decision, stage: 2, reasons: result.reasons });
    }
    return decided;
  }

  countPending(): Promise<number> {
    return this.repo.countPending(this.db);
  }

  find(accountId: number, projectId: number): Promise<EvaluationRow | null> {
    return this.repo.find(this.db, accountId, projectId);
  }
}
