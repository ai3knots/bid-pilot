import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { projectEvaluations } from "../matching/matching.schema.js";
import { projectClientInfo, projects } from "./projects.schema.js";
import type { ClientFacts, FeedDecision, FeedItem, NewProject, ProjectFacts } from "./projects.types.js";

type ProjectRow = typeof projects.$inferSelect;
type ClientRow = typeof projectClientInfo.$inferSelect;

const num = (v: number | null): string | null => (v === null ? null : numberToNumeric(v));

export function toFacts(r: ProjectRow): ProjectFacts {
  return {
    id: r.id,
    freelancerProjectId: r.freelancerProjectId,
    postedAt: r.postedAt,
    firstSeenAt: r.firstSeenAt,
    title: r.title,
    description: r.description,
    type: r.type,
    status: r.status,
    currencyCode: r.currencyCode,
    exchangeRate: numericToNumber(r.exchangeRate),
    budgetMin: numericToNumber(r.budgetMin),
    budgetMax: numericToNumber(r.budgetMax),
    skills: r.skills,
    bidCount: r.bidCount,
    bidAvg: numericToNumber(r.bidAvg),
    isLocal: r.isLocal,
    isHireMe: r.isHireMe,
    sellerKycRequired: r.sellerKycRequired,
    upgrades: r.upgrades,
    stale: r.stale,
    detectionLagSeconds: r.detectionLagSeconds,
  };
}

export function toClientFacts(r: ClientRow): ClientFacts {
  return {
    countryCode: r.countryCode,
    countryName: r.countryName,
    paymentVerified: r.paymentVerified,
    emailVerified: r.emailVerified,
    depositMade: r.depositMade,
    identityVerified: r.identityVerified,
    rating: { entireHistory: numericToNumber(r.ratingEntireHistory), last12months: numericToNumber(r.rating12Months), last3months: numericToNumber(r.rating3Months) },
    upgrades: r.upgrades,
  };
}

export interface FeedQuery {
  accountId: number;
  limit: number;
  decision?: FeedDecision | undefined;
  /** Hide projects skipped only because of an excluded skill (PRD FR-012 when the account hides them). */
  hideExcluded: boolean;
  after?: { postedAt: Date; id: number } | undefined;
}

export class ProjectsRepository {
  /** Inserts projects we have not seen. Returns only the ones that were new (a duplicate is silently ignored). */
  async insertNew(exec: Executor, rows: readonly NewProject[]): Promise<ProjectFacts[]> {
    if (!rows.length) return [];
    const inserted = await exec
      .insert(projects)
      .values(
        rows.map((p) => ({
          freelancerProjectId: p.freelancerProjectId,
          postedAt: p.postedAt,
          title: p.title,
          description: p.description,
          type: p.type,
          status: p.status,
          currencyCode: p.currencyCode,
          exchangeRate: p.exchangeRate === null ? null : p.exchangeRate.toFixed(6),
          budgetMin: num(p.budgetMin),
          budgetMax: num(p.budgetMax),
          skills: p.skills,
          skillIds: p.skills.map((s) => s.id),
          bidCount: p.bidCount,
          bidAvg: num(p.bidAvg),
          isLocal: p.isLocal,
          isHireMe: p.isHireMe,
          sellerKycRequired: p.sellerKycRequired,
          upgrades: p.upgrades,
          stale: p.stale,
          detectionLagSeconds: p.detectionLagSeconds,
        })),
      )
      .onConflictDoNothing({ target: projects.freelancerProjectId })
      .returning();
    return inserted.map(toFacts);
  }

  async existingFreelancerIds(exec: Executor, ids: readonly number[]): Promise<Set<number>> {
    if (!ids.length) return new Set();
    const rows = await exec.select({ id: projects.freelancerProjectId }).from(projects).where(inArray(projects.freelancerProjectId, [...ids]));
    return new Set(rows.map((r) => r.id));
  }

  async findByIds(exec: Executor, ids: readonly number[]): Promise<ProjectFacts[]> {
    if (!ids.length) return [];
    return (await exec.select().from(projects).where(inArray(projects.id, [...ids]))).map(toFacts);
  }

  async findById(exec: Executor, id: number): Promise<ProjectFacts | null> {
    return (await this.findByIds(exec, [id]))[0] ?? null;
  }

  async upsertClient(exec: Executor, projectId: number, c: ClientFacts): Promise<void> {
    const values = {
      projectId,
      countryCode: c.countryCode,
      countryName: c.countryName,
      paymentVerified: c.paymentVerified,
      emailVerified: c.emailVerified,
      depositMade: c.depositMade,
      identityVerified: c.identityVerified,
      ratingEntireHistory: num(c.rating.entireHistory),
      rating12Months: num(c.rating.last12months),
      rating3Months: num(c.rating.last3months),
      upgrades: c.upgrades,
      fetchedAt: new Date(),
    };
    await exec.insert(projectClientInfo).values(values).onConflictDoUpdate({ target: projectClientInfo.projectId, set: values });
  }

  async findClient(exec: Executor, projectId: number): Promise<ClientFacts | null> {
    const [row] = await exec.select().from(projectClientInfo).where(eq(projectClientInfo.projectId, projectId)).limit(1);
    return row ? toClientFacts(row) : null;
  }

  async deleteFirstSeenBefore(exec: Executor, before: Date): Promise<number> {
    const rows = await exec.delete(projects).where(lt(projects.firstSeenAt, before)).returning({ id: projects.id });
    return rows.length;
  }

  /** Newest first, keyset-paginated on (posted_at, id): stable while new projects keep arriving. Fetches one extra row to learn if there is a next page. */
  async feed(exec: Executor, q: FeedQuery): Promise<FeedItem[]> {
    const conditions: (SQL | undefined)[] = [eq(projectEvaluations.accountId, q.accountId)];
    if (q.decision) conditions.push(eq(projectEvaluations.decision, q.decision));
    if (q.hideExcluded) conditions.push(sql`not (${projectEvaluations.reasons} @> '[{"code":"EXCLUDED_SKILL"}]'::jsonb)`);
    if (q.after) conditions.push(sql`(${projects.postedAt}, ${projects.id}) < (${q.after.postedAt.toISOString()}::timestamptz, ${q.after.id})`);

    const rows = await exec
      .select({ project: projects, client: projectClientInfo, evaluation: projectEvaluations })
      .from(projectEvaluations)
      .innerJoin(projects, eq(projects.id, projectEvaluations.projectId))
      .leftJoin(projectClientInfo, eq(projectClientInfo.projectId, projects.id))
      .where(and(...conditions))
      .orderBy(desc(projects.postedAt), desc(projects.id))
      .limit(q.limit + 1);

    return rows.map((r) => ({
      project: toFacts(r.project),
      client: r.client ? toClientFacts(r.client) : null,
      evaluation: { decision: r.evaluation.decision, stage: r.evaluation.stage, reasons: r.evaluation.reasons, bidState: r.evaluation.bidState },
    }));
  }
}
