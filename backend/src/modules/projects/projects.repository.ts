import { and, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { bids } from "../bids/bids.schema.js";
import { projectEvaluations } from "../matching/matching.schema.js";
import { projectClientInfo, projects } from "./projects.schema.js";
import { LISTING_KEYS, type ClientFacts, type FeedDecision, type FeedItem, type ListingType, type LookupItem, type NewProject, type ProjectFacts } from "./projects.types.js";

type ProjectRow = typeof projects.$inferSelect;
type ClientRow = typeof projectClientInfo.$inferSelect;

const num = (v: number | null): string | null => (v === null ? null : numberToNumeric(v));

const sameMoney = (stored: string | null, next: number | null): boolean => {
  if (stored === null && next === null) return true;
  if (stored === null || next === null) return false;
  return numericToNumber(stored) === next;
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** True when Freelancer-facing fields on a stored row differ from a fresh search hit. */
function liveFactsChanged(row: ProjectRow, p: NewProject): boolean {
  return (
    row.status !== p.status ||
    row.title !== p.title ||
    row.description !== p.description ||
    row.bidCount !== p.bidCount ||
    !sameMoney(row.bidAvg, p.bidAvg) ||
    !sameMoney(row.budgetMin, p.budgetMin) ||
    !sameMoney(row.budgetMax, p.budgetMax) ||
    row.seoUrl !== p.seoUrl ||
    row.language !== p.language ||
    row.sellerKycRequired !== p.sellerKycRequired ||
    !sameJson(row.upgrades, p.upgrades) ||
    !sameJson(row.skills, p.skills)
  );
}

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
    seoUrl: r.seoUrl,
    language: r.language,
    upgrades: r.upgrades,
    stale: r.stale,
    detectionLagSeconds: r.detectionLagSeconds,
  };
}

export function toClientFacts(r: ClientRow): ClientFacts {
  return {
    countryCode: r.countryCode,
    countryName: r.countryName,
    city: r.city,
    username: r.username,
    paymentVerified: r.paymentVerified,
    emailVerified: r.emailVerified,
    depositMade: r.depositMade,
    identityVerified: r.identityVerified,
    rating: { entireHistory: numericToNumber(r.ratingEntireHistory), last12months: numericToNumber(r.rating12Months), last3months: numericToNumber(r.rating3Months) },
    reviewCount: { entireHistory: r.reviewCountEntireHistory, last12months: null, last3months: null },
    upgrades: r.upgrades,
  };
}

export interface FeedQuery {
  accountId: number;
  limit: number;
  decision?: FeedDecision | undefined;
  /** Hide projects skipped only because of an excluded skill (PRD FR-012 when the account hides them). */
  hideExcluded: boolean;
  projectType?: "fixed" | "hourly" | undefined;
  /** Any of these listing types (a project that is featured OR urgent). */
  listing?: readonly ListingType[] | undefined;
  /** Substring match on title or description (case-insensitive). */
  q?: string | undefined;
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
          seoUrl: p.seoUrl,
          language: p.language,
          upgrades: p.upgrades,
          stale: p.stale,
          detectionLagSeconds: p.detectionLagSeconds,
        })),
      )
      .onConflictDoNothing({ target: projects.freelancerProjectId })
      .returning();
    return inserted.map(toFacts);
  }

  /**
   * Refreshes Freelancer-facing fields for projects we already store. Only rows whose live facts changed are updated
   * (and returned), so a quiet poll does not spam the search page.
   */
  async refreshLive(exec: Executor, rows: readonly NewProject[]): Promise<number[]> {
    if (!rows.length) return [];
    const incoming = new Map(rows.map((r) => [r.freelancerProjectId, r]));
    const existing = await exec.select().from(projects).where(inArray(projects.freelancerProjectId, [...incoming.keys()]));
    const changed: number[] = [];
    for (const row of existing) {
      const p = incoming.get(row.freelancerProjectId);
      if (!p || !liveFactsChanged(row, p)) continue;
      await exec
        .update(projects)
        .set({
          status: p.status,
          title: p.title,
          description: p.description,
          bidCount: p.bidCount,
          bidAvg: num(p.bidAvg),
          budgetMin: num(p.budgetMin),
          budgetMax: num(p.budgetMax),
          skills: p.skills,
          skillIds: p.skills.map((s) => s.id),
          seoUrl: p.seoUrl,
          language: p.language,
          upgrades: p.upgrades,
          sellerKycRequired: p.sellerKycRequired,
        })
        .where(eq(projects.id, row.id));
      changed.push(row.id);
    }
    return changed;
  }

  async existingFreelancerIds(exec: Executor, ids: readonly number[]): Promise<Set<number>> {
    if (!ids.length) return new Set();
    const rows = await exec.select({ id: projects.freelancerProjectId }).from(projects).where(inArray(projects.freelancerProjectId, [...ids]));
    return new Set(rows.map((r) => r.id));
  }

  /** Accounts that already have an evaluation for any of these projects (the Search feed audience). */
  async accountIdsForProjects(exec: Executor, projectIds: readonly number[]): Promise<{ accountId: number; projectId: number }[]> {
    if (!projectIds.length) return [];
    return exec
      .selectDistinct({ accountId: projectEvaluations.accountId, projectId: projectEvaluations.projectId })
      .from(projectEvaluations)
      .where(inArray(projectEvaluations.projectId, [...projectIds]));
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
      city: c.city,
      username: c.username,
      paymentVerified: c.paymentVerified,
      emailVerified: c.emailVerified,
      depositMade: c.depositMade,
      identityVerified: c.identityVerified,
      ratingEntireHistory: num(c.rating.entireHistory),
      rating12Months: num(c.rating.last12months),
      rating3Months: num(c.rating.last3months),
      reviewCountEntireHistory: c.reviewCount.entireHistory,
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

  /**
   * A stored project by the path of its freelancer.com address, with what this account decided about it (nothing, if it was never
   * evaluated for the account). Compared without regard to case; the table only holds a few days of projects.
   */
  async findBySeoUrl(exec: Executor, accountId: number, seoUrl: string): Promise<LookupItem | null> {
    const [r] = await exec
      .select({ project: projects, client: projectClientInfo, evaluation: projectEvaluations, bid: { id: bids.id, status: bids.status, source: bids.source } })
      .from(projects)
      .leftJoin(projectEvaluations, and(eq(projectEvaluations.projectId, projects.id), eq(projectEvaluations.accountId, accountId)))
      .leftJoin(projectClientInfo, eq(projectClientInfo.projectId, projects.id))
      .leftJoin(bids, and(eq(bids.accountId, accountId), eq(bids.freelancerProjectId, projects.freelancerProjectId)))
      .where(sql`lower(${projects.seoUrl}) = lower(${seoUrl})`)
      .orderBy(desc(projects.id))
      .limit(1);
    if (!r) return null;
    return {
      project: toFacts(r.project),
      client: r.client ? toClientFacts(r.client) : null,
      evaluation: r.evaluation ? { decision: r.evaluation.decision, stage: r.evaluation.stage, reasons: r.evaluation.reasons, bidState: r.evaluation.bidState } : null,
      myBid: r.bid ? { bidId: r.bid.id, status: r.bid.status, source: r.bid.source } : null,
      suggested: null,
      aiEligible: null,
    };
  }

  /** Newest first, keyset-paginated on (posted_at, id): stable while new projects keep arriving. Fetches one extra row to learn if there is a next page. */
  async feed(exec: Executor, q: FeedQuery): Promise<FeedItem[]> {
    const conditions: (SQL | undefined)[] = [eq(projectEvaluations.accountId, q.accountId)];
    if (q.decision) conditions.push(eq(projectEvaluations.decision, q.decision));
    if (q.projectType) conditions.push(eq(projects.type, q.projectType));
    if (q.listing?.length) {
      // The client's flags (details call) are authoritative; the search result's are the fallback until they arrive.
      const flags = q.listing.map((t) => sql`coalesce(${projectClientInfo.upgrades} ->> ${LISTING_KEYS[t]}, ${projects.upgrades} ->> ${LISTING_KEYS[t]}) = 'true'`);
      conditions.push(or(...flags));
    }
    if (q.hideExcluded) conditions.push(sql`not (${projectEvaluations.reasons} @> '[{"code":"EXCLUDED_SKILL"}]'::jsonb)`);
    if (q.q) {
      const needle = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
      conditions.push(sql`(${projects.title} ilike ${needle} escape '\' or ${projects.description} ilike ${needle} escape '\')`);
    }
    if (q.after) conditions.push(sql`(${projects.postedAt}, ${projects.id}) < (${q.after.postedAt.toISOString()}::timestamptz, ${q.after.id})`);

    const rows = await exec
      .select({ project: projects, client: projectClientInfo, evaluation: projectEvaluations, bid: { id: bids.id, status: bids.status, source: bids.source } })
      .from(projectEvaluations)
      .innerJoin(projects, eq(projects.id, projectEvaluations.projectId))
      .leftJoin(projectClientInfo, eq(projectClientInfo.projectId, projects.id))
      .leftJoin(bids, and(eq(bids.accountId, q.accountId), eq(bids.freelancerProjectId, projects.freelancerProjectId)))
      .where(and(...conditions))
      .orderBy(desc(projects.postedAt), desc(projects.id))
      .limit(q.limit + 1);

    return rows.map((r) => ({
      project: toFacts(r.project),
      client: r.client ? toClientFacts(r.client) : null,
      evaluation: { decision: r.evaluation.decision, stage: r.evaluation.stage, reasons: r.evaluation.reasons, bidState: r.evaluation.bidState },
      myBid: r.bid ? { bidId: r.bid.id, status: r.bid.status, source: r.bid.source } : null,
      suggested: null,
      aiEligible: null,
    }));
  }
}
