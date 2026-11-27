import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import { projects } from "../projects/projects.schema.js";
import { projectEvaluations } from "./matching.schema.js";
import type { EvaluationRow, Reason } from "./matching.types.js";

type Row = typeof projectEvaluations.$inferSelect;

const toRow = (r: Row): EvaluationRow => ({
  id: r.id,
  accountId: r.accountId,
  projectId: r.projectId,
  decision: r.decision,
  stage: r.stage,
  // Stored as plain JSON; every writer in this module uses ReasonCode values.
  reasons: r.reasons as Reason[],
  bidState: r.bidState,
});

export interface NewEvaluation {
  accountId: number;
  projectId: number;
  decision: "pending" | "skip";
  stage: 1;
  reasons: Reason[];
}

export class MatchingRepository {
  /** Records stage-1 outcomes. A project is evaluated once per account: a duplicate is ignored, so a retry cannot flip a decision. */
  async insertMany(exec: Executor, rows: readonly NewEvaluation[]): Promise<EvaluationRow[]> {
    if (!rows.length) return [];
    const now = new Date();
    const inserted = await exec
      .insert(projectEvaluations)
      .values(rows.map((r) => ({ ...r, decidedAt: r.decision === "skip" ? now : null })))
      .onConflictDoNothing({ target: [projectEvaluations.accountId, projectEvaluations.projectId] })
      .returning();
    return inserted.map(toRow);
  }

  /** Projects that still have a pending evaluation, oldest first, so the ones closest to expiring are served first. */
  async pendingProjects(exec: Executor, limit: number): Promise<{ projectId: number; freelancerProjectId: number; postedAt: Date }[]> {
    return exec
      .selectDistinct({ projectId: projects.id, freelancerProjectId: projects.freelancerProjectId, postedAt: projects.postedAt })
      .from(projectEvaluations)
      .innerJoin(projects, eq(projects.id, projectEvaluations.projectId))
      .where(eq(projectEvaluations.decision, "pending"))
      .orderBy(asc(projects.postedAt))
      .limit(limit);
  }

  async pendingForProject(exec: Executor, projectId: number): Promise<EvaluationRow[]> {
    const rows = await exec
      .select()
      .from(projectEvaluations)
      .where(and(eq(projectEvaluations.projectId, projectId), eq(projectEvaluations.decision, "pending")));
    return rows.map(toRow);
  }

  async decide(exec: Executor, id: number, outcome: { decision: "would_bid" | "skip"; reasons: Reason[] }): Promise<void> {
    await exec
      .update(projectEvaluations)
      .set({ decision: outcome.decision, stage: 2, reasons: outcome.reasons, decidedAt: new Date() })
      // Only a pending evaluation can be decided: a concurrent poll that got there first wins and nothing is overwritten.
      .where(and(eq(projectEvaluations.id, id), eq(projectEvaluations.decision, "pending")));
  }

  /** Pending evaluations that waited too long for details are closed as skipped. Returns how many. */
  async expirePending(exec: Executor, projectIds: readonly number[], reason: Reason): Promise<number> {
    if (!projectIds.length) return 0;
    const rows = await exec
      .update(projectEvaluations)
      .set({ decision: "skip", reasons: [reason], decidedAt: new Date() })
      .where(and(inArray(projectEvaluations.projectId, [...projectIds]), eq(projectEvaluations.decision, "pending")))
      .returning({ id: projectEvaluations.id });
    return rows.length;
  }

  async countPending(exec: Executor): Promise<number> {
    const [row] = await exec.select({ n: sql<number>`count(*)::int` }).from(projectEvaluations).where(eq(projectEvaluations.decision, "pending"));
    return row?.n ?? 0;
  }

  async findById(exec: Executor, id: number): Promise<EvaluationRow | null> {
    const [row] = await exec.select().from(projectEvaluations).where(eq(projectEvaluations.id, id)).limit(1);
    return row ? toRow(row) : null;
  }

  async setBidState(exec: Executor, id: number, state: "none" | "scheduled" | "done" | "failed", scheduledFor: Date | null = null): Promise<void> {
    await exec.update(projectEvaluations).set({ bidState: state, scheduledFor }).where(eq(projectEvaluations.id, id));
  }

  /** A project that looked good turned out not to be (settings changed, or Freelancer refused it): record why. */
  async overrideSkip(exec: Executor, id: number, reasons: Reason[]): Promise<void> {
    await exec.update(projectEvaluations).set({ decision: "skip", reasons, bidState: "failed", scheduledFor: null, decidedAt: new Date() }).where(eq(projectEvaluations.id, id));
  }

  /** Matched projects that no bid has been made or finally refused for yet, on accounts set up to bid by themselves. */
  async dueForBidding(exec: Executor, postedSince: Date): Promise<{ evaluationId: number; accountId: number; projectId: number; postedAt: Date; firstSeenAt: Date }[]> {
    return exec
      .select({ evaluationId: projectEvaluations.id, accountId: projectEvaluations.accountId, projectId: projectEvaluations.projectId, postedAt: projects.postedAt, firstSeenAt: projects.firstSeenAt })
      .from(projectEvaluations)
      .innerJoin(projects, eq(projects.id, projectEvaluations.projectId))
      .innerJoin(freelancerAccounts, eq(freelancerAccounts.id, projectEvaluations.accountId))
      .where(
        and(
          eq(projectEvaluations.decision, "would_bid"),
          inArray(projectEvaluations.bidState, ["none", "scheduled"]),
          eq(freelancerAccounts.status, "active"),
          eq(freelancerAccounts.executionMode, "auto"),
          sql`${projects.postedAt} >= ${postedSince.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(projects.postedAt));
  }

  async find(exec: Executor, accountId: number, projectId: number): Promise<EvaluationRow | null> {
    const [row] = await exec
      .select()
      .from(projectEvaluations)
      .where(and(eq(projectEvaluations.accountId, accountId), eq(projectEvaluations.projectId, projectId)))
      .limit(1);
    return row ? toRow(row) : null;
  }
}
