import type { Db } from "../../infra/db/client.js";
import type { FlnClientInfo, FlnProject } from "../../infra/freelancer/projectsApi.js";
import { NotFoundError } from "../../shared/errors/appError.js";
import { decodeKeyset, encodeKeyset } from "../../shared/http/cursor.js";
import type { ProjectsRepository } from "./projects.repository.js";
import type { ClientFacts, FeedDecision, FeedPage, NewProject, ProjectFacts } from "./projects.types.js";

export const encodeCursor = (p: { postedAt: Date; id: number }): string => encodeKeyset(p.postedAt, p.id);

export function decodeCursor(cursor: string): { postedAt: Date; id: number } {
  const k = decodeKeyset(cursor);
  return { postedAt: k.at, id: k.id };
}

export interface RecordContext {
  now: Date;
  /** Projects older than this when first seen are stored but never evaluated (a cold start sees mostly old ones). */
  maxAgeSeconds: number;
  /**
   * The start of our previous successful poll. A project posted after this moment appeared while we were watching,
   * so the gap between posting and our first sight of it is a real detection latency. Null on the very first poll.
   */
  observedSince: Date | null;
}

export class ProjectsService {
  constructor(
    private readonly db: Db,
    private readonly repo: ProjectsRepository,
  ) {}

  /** Stores projects not seen before and returns exactly those (new ones only). */
  async recordNew(found: readonly FlnProject[], ctx: RecordContext): Promise<ProjectFacts[]> {
    const rows: NewProject[] = found.map((p) => {
      const ageSeconds = Math.max(0, Math.round((ctx.now.getTime() - p.postedAt.getTime()) / 1000));
      const stale = ageSeconds > ctx.maxAgeSeconds;
      const observed = ctx.observedSince !== null && p.postedAt.getTime() >= ctx.observedSince.getTime();
      return {
        freelancerProjectId: p.freelancerProjectId,
        postedAt: p.postedAt,
        title: p.title,
        description: p.description,
        type: p.type,
        status: p.status,
        currencyCode: p.currency.code,
        exchangeRate: p.currency.exchangeRate,
        budgetMin: p.budget.min,
        budgetMax: p.budget.max,
        skills: p.skills,
        bidCount: p.bidCount,
        bidAvg: p.bidAvg,
        isLocal: p.isLocal,
        isHireMe: p.isHireMe,
        sellerKycRequired: p.sellerKycRequired,
        upgrades: p.upgrades,
        stale,
        detectionLagSeconds: !stale && observed ? ageSeconds : null,
      };
    });
    return this.repo.insertNew(this.db, rows);
  }

  facts(ids: readonly number[]): Promise<ProjectFacts[]> {
    return this.repo.findByIds(this.db, ids);
  }

  async get(id: number): Promise<ProjectFacts> {
    const project = await this.repo.findById(this.db, id);
    if (!project) throw new NotFoundError("Project not found");
    return project;
  }

  clientOf(projectId: number): Promise<ClientFacts | null> {
    return this.repo.findClient(this.db, projectId);
  }

  async saveClient(projectId: number, client: FlnClientInfo | null, upgrades: Record<string, boolean>): Promise<ClientFacts> {
    const facts: ClientFacts = {
      countryCode: client?.country?.code ?? null,
      countryName: client?.country?.name ?? null,
      paymentVerified: client?.paymentVerified ?? false,
      emailVerified: client?.emailVerified ?? false,
      depositMade: client?.depositMade ?? false,
      identityVerified: client?.identityVerified ?? false,
      rating: client?.rating ?? { entireHistory: null, last12months: null, last3months: null },
      upgrades,
    };
    await this.repo.upsertClient(this.db, projectId, facts);
    return facts;
  }

  /** The project feed for one account, newest first, in keyset pages. */
  async feed(accountId: number, opts: { limit: number; cursor?: string | undefined; decision?: FeedDecision | undefined; hideExcluded: boolean }): Promise<FeedPage> {
    const after = opts.cursor ? decodeCursor(opts.cursor) : undefined;
    const rows = await this.repo.feed(this.db, { accountId, limit: opts.limit, decision: opts.decision, hideExcluded: opts.hideExcluded, after });
    const items = rows.slice(0, opts.limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > opts.limit && last ? encodeCursor(last.project) : null };
  }

  /** Deletes projects first seen before the retention window; evaluations and client info go with them. */
  purge(retentionDays: number, now: Date): Promise<number> {
    return this.repo.deleteFirstSeenBefore(this.db, new Date(now.getTime() - retentionDays * 86_400_000));
  }
}
