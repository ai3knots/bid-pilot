import type { Db } from "../../infra/db/client.js";
import type { FlnClientInfo, FlnProject } from "../../infra/freelancer/projectsApi.js";
import { NotFoundError, ValidationError } from "../../shared/errors/appError.js";
import { decodeKeyset, encodeKeyset } from "../../shared/http/cursor.js";
import type { ProjectsRepository } from "./projects.repository.js";
import { seoPathFromLink } from "./projects.present.js";
import type {
  ClientFacts,
  FeedDecision,
  FeedEnricher,
  FeedPage,
  ListingType,
  LookupReporter,
  LookupResult,
  NewProject,
  ProjectFacts,
} from "./projects.types.js";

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
  private enricher: FeedEnricher | null = null;
  private reporter: LookupReporter | null = null;

  constructor(
    private readonly db: Db,
    private readonly repo: ProjectsRepository,
  ) {}

  /** Stores projects not seen before and returns exactly those (new ones only). */
  async recordNew(found: readonly FlnProject[], ctx: RecordContext): Promise<ProjectFacts[]> {
    return (await this.syncFromSearch(found, ctx)).inserted;
  }

  /**
   * Inserts brand-new Freelancer projects and refreshes live facts (bid count, status, budget, upgrades, …) on ones we
   * already hold. Search stays current because re-seen hits are written back, not discarded.
   */
  async syncFromSearch(found: readonly FlnProject[], ctx: RecordContext): Promise<{ inserted: ProjectFacts[]; refreshedIds: number[] }> {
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
        seoUrl: p.seoUrl,
        language: p.language,
        upgrades: p.upgrades,
        stale,
        detectionLagSeconds: !stale && observed ? ageSeconds : null,
      };
    });
    if (!rows.length) return { inserted: [], refreshedIds: [] };
    const known = await this.repo.existingFreelancerIds(
      this.db,
      rows.map((r) => r.freelancerProjectId),
    );
    const toInsert = rows.filter((r) => !known.has(r.freelancerProjectId));
    const toRefresh = rows.filter((r) => known.has(r.freelancerProjectId));
    const [inserted, refreshedIds] = await Promise.all([this.repo.insertNew(this.db, toInsert), this.repo.refreshLive(this.db, toRefresh)]);
    return { inserted, refreshedIds };
  }

  /** Accounts that already evaluated these projects — who should hear about live updates. */
  accountWatchers(projectIds: readonly number[]): Promise<{ accountId: number; projectId: number }[]> {
    return this.repo.accountIdsForProjects(this.db, projectIds);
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
      city: client?.city ?? null,
      username: client?.username ?? null,
      paymentVerified: client?.paymentVerified ?? false,
      emailVerified: client?.emailVerified ?? false,
      depositMade: client?.depositMade ?? false,
      identityVerified: client?.identityVerified ?? false,
      rating: client?.rating ?? { entireHistory: null, last12months: null, last3months: null },
      reviewCount: client?.reviewCount ?? { entireHistory: null, last12months: null, last3months: null },
      upgrades,
    };
    await this.repo.upsertClient(this.db, projectId, facts);
    return facts;
  }

  /**
   * "Why did BidPilot not pick this project?": looks up a project by its freelancer.com link and says what this account's
   * rules decided about it. Only stored projects can be answered (BidPilot keeps a few days of them); nothing is fetched from
   * Freelancer, so this costs none of the call budget.
   */
  async lookup(accountId: number, link: string): Promise<LookupResult> {
    const seo = seoPathFromLink(link);
    if (!seo) {
      throw new ValidationError([{ path: "link", message: "must be a link to a project on freelancer.com, like https://www.freelancer.com/projects/category/Project-Title" }]);
    }
    const found = await this.repo.findBySeoUrl(this.db, accountId, seo);
    if (!found) {
      return {
        found: false,
        item: null,
        hint: "BidPilot has not seen this project. It may have been posted before BidPilot started watching, be older than the few days BidPilot keeps projects, or carry none of the skills BidPilot searches for.",
        report: null,
      };
    }
    const [extra] = this.enricher ? await this.enricher.enrich(accountId, [found]) : [];
    const item = { ...found, suggested: extra?.suggested ?? null, aiEligible: extra?.aiEligible ?? null };
    const hint = item.evaluation
      ? null
      : item.project.stale
        ? "BidPilot saw this project, but it was already older than the age limit when it first appeared, so it was never evaluated."
        : "BidPilot saw this project but did not evaluate it for this account (the account was paused or had no skills switched on at the time, or was added afterwards).";
    const report = this.reporter ? await this.reporter.build(accountId, item) : null;
    return { found: true, item, hint, report };
  }

  /** Binds what the feed needs from other modules (suggested price, AI eligibility). Done once, by the container. */
  bindEnricher(enricher: FeedEnricher): void {
    this.enricher = enricher;
  }

  /** Binds the Project Report checklist builder (matching + templates). Done once, by the container. */
  bindReporter(reporter: LookupReporter): void {
    this.reporter = reporter;
  }

  /**
   * The project feed for one account, newest first, in keyset pages. `aiMismatch` keeps only the projects on this page that the
   * account's AI filters would not give an AI bid, so a page can come back shorter than `limit` while `nextCursor` is still set.
   */
  async feed(
    accountId: number,
    opts: {
      limit: number;
      cursor?: string | undefined;
      decision?: FeedDecision | undefined;
      hideExcluded: boolean;
      projectType?: "fixed" | "hourly" | undefined;
      listing?: readonly ListingType[] | undefined;
      q?: string | undefined;
      aiMismatch?: boolean | undefined;
    },
  ): Promise<FeedPage> {
    const after = opts.cursor ? decodeCursor(opts.cursor) : undefined;
    const rows = await this.repo.feed(this.db, {
      accountId,
      limit: opts.limit,
      decision: opts.decision,
      hideExcluded: opts.hideExcluded,
      projectType: opts.projectType,
      listing: opts.listing,
      q: opts.q,
      after,
    });
    let items = rows.slice(0, opts.limit);
    const last = items.at(-1);
    const nextCursor = rows.length > opts.limit && last ? encodeCursor(last.project) : null;
    if (this.enricher && items.length) {
      const extra = await this.enricher.enrich(accountId, items);
      items = items.map((item, i) => ({ ...item, suggested: extra[i]?.suggested ?? null, aiEligible: extra[i]?.aiEligible ?? null }));
    }
    if (opts.aiMismatch) items = items.filter((item) => item.aiEligible === false);
    return { items, nextCursor };
  }

  /** Deletes projects first seen before the retention window; evaluations and client info go with them. */
  purge(retentionDays: number, now: Date): Promise<number> {
    return this.repo.deleteFirstSeenBefore(this.db, new Date(now.getTime() - retentionDays * 86_400_000));
  }
}
