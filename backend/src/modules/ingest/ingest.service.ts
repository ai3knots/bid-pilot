import type { Db } from "../../infra/db/client.js";
import { fetchProjectDetails, searchActiveProjects, type FlnProject } from "../../infra/freelancer/projectsApi.js";
import { FlnError, type FreelancerReader } from "../../infra/freelancer/reader.js";
import { LocalRateLimitError, RateTrackingReader } from "../../infra/freelancer/rateLimited.js";
import type { Logger } from "../../infra/logging/logger.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import { PreconditionFailedError } from "../../shared/errors/appError.js";
import type { AccountsService } from "../accounts/index.js";
import { MatchingService, type MatchProfile } from "../matching/index.js";
import type { ProjectsService } from "../projects/index.js";
import type { IngestRepository } from "./ingest.repository.js";
import { noopListener, type DecisionListener, type IngestSettings, type PollSummary, type ProjectWatch, type WouldBidEvent } from "./ingest.types.js";

const chunk = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

export interface IngestDeps {
  db: Db;
  repo: IngestRepository;
  accounts: AccountsService;
  matching: MatchingService;
  projects: ProjectsService;
  settings: IngestSettings;
  logger: Logger;
  /**
   * The system's own Freelancer client (built from INGEST_FLN_TOKEN, already counted against its own rate budget). When it is
   * given, the poller uses it and nothing else: if Freelancer rejects it the poll fails and says so, it does not borrow a
   * person's token. When it is absent the poller uses the first active account's token.
   */
  systemReader?: FreelancerReader | undefined;
  listener?: DecisionListener;
  /** Watches for projects the team wants to hear about whatever the accounts' settings say. Absent: nothing extra is read. */
  watch?: ProjectWatch | undefined;
  now?: () => Date;
}

/**
 * One poll cycle of the shared project ingestor.
 *
 *  1. Find who to watch for: active accounts and their skills (read fresh, so settings changes apply at once).
 *  2. One token searches for the newest projects carrying any of those skills. The projects are stored once, for
 *     everyone; a project first seen already too old is stored quietly and never evaluated.
 *  3. Stage 1 (free, from the search result) decides per account; survivors become `pending`.
 *  4. Pending projects get their client's details in batched calls; stage 2 decides per account.
 *
 * State lives in the database, not in this process: a pending evaluation survives a crash or a failed details call and is
 * picked up by the next poll, until it ages out.
 */
export class IngestService {
  private readonly now: () => Date;
  private readonly listener: DecisionListener;

  constructor(private readonly deps: IngestDeps) {
    this.now = deps.now ?? (() => new Date());
    this.listener = deps.listener ?? noopListener;
  }

  /** Runs one cycle. Always records a poll run; rethrows the error after recording a failed one so the caller can back off. */
  async pollOnce(): Promise<PollSummary> {
    const startedAt = this.now();
    const record = (outcome: "ok" | "idle" | "throttled" | "error", s: Partial<PollSummary>, errorCode: string | null = null) =>
      this.deps.repo.insertRun(this.deps.db, {
        startedAt,
        finishedAt: this.now(),
        outcome,
        accountId: s.accountId ?? null,
        tokenSource: s.tokenSource ?? null,
        returned: s.returned ?? 0,
        newProjects: s.newProjects ?? 0,
        staleProjects: s.staleProjects ?? 0,
        malformed: s.malformed ?? 0,
        evaluations: s.evaluations ?? 0,
        wouldBid: s.wouldBid ?? 0,
        pending: s.pending ?? 0,
        rateRemaining: s.rateRemaining ?? null,
        errorCode,
        durationMs: this.now().getTime() - startedAt.getTime(),
      });

    const progress: Partial<PollSummary> = {};
    try {
      const cycle = await this.cycle(startedAt, progress);
      const summary: PollSummary = { ...cycle, durationMs: this.now().getTime() - startedAt.getTime() };
      await record(summary.outcome, summary);
      return summary;
    } catch (err) {
      // A failed poll still reports what it left waiting, so a stuck backlog is visible in the history.
      progress.pending ??= await this.deps.matching.countPending().catch(() => 0);
      const code = err instanceof LocalRateLimitError ? "LOCAL_RATE_LIMIT" : err instanceof FlnError ? (err.status ? `HTTP_${err.status}` : (err.errorCode ?? "NETWORK")) : "INTERNAL";
      await record(err instanceof LocalRateLimitError ? "throttled" : "error", progress, code).catch((e: unknown) => this.deps.logger.error({ err: e }, "could not record the poll run"));
      throw err;
    } finally {
      // Whatever the poll did, what is waiting to be delivered is sent, beside the poll.
      this.deps.watch?.flush();
    }
  }

  private async cycle(startedAt: Date, progress: Partial<PollSummary>): Promise<PollSummary> {
    const { settings, logger } = this.deps;
    const profiles = await this.deps.matching.loadProfiles();
    if (!profiles.length) {
      return { outcome: "idle", accountId: null, tokenSource: null, returned: 0, newProjects: 0, staleProjects: 0, malformed: 0, evaluations: 0, wouldBid: 0, pending: 0, rateRemaining: null, durationMs: 0 };
    }

    const { accountId, reader: baseReader, source } = await this.pollReader(profiles);
    // Every call of this poll (search pages, details) reports its headroom; the poll records the lowest.
    const reader = new RateTrackingReader(baseReader);
    progress.accountId = accountId;
    progress.tokenSource = source;

    // ---- search and store --------------------------------------------------------------------------------------
    // Only projects updated within the age a project is still worth a bid are asked for: a project older than that is stale on
    // arrival and never bid on, so asking for it only makes every poll heavier.
    const updatedSince = settings.recentOnly ? new Date(startedAt.getTime() - (settings.maxProjectAgeSeconds + 60) * 1000) : undefined;
    const found = new Map<number, FlnProject>();
    let malformed = 0;
    let searchTruncated = false;
    for (const skillIds of chunk(MatchingService.searchSkillIds(profiles), settings.skillsPerQuery)) {
      const result = await searchActiveProjects(reader, { skillIds, limit: settings.searchLimit, maxPages: settings.searchMaxPages ?? 1, updatedSince, projectTypes: settings.projectTypes });
      for (const p of result.projects) found.set(p.freelancerProjectId, p);
      malformed += result.malformed;
      if (result.truncated) {
        searchTruncated = true;
        logger.warn({ pages: result.pages, limit: settings.searchLimit, totalCount: result.totalCount }, "search ran out of pages while they were still full; some matching projects may not have been read");
      }
    }
    const watch = this.deps.watch;
    if (watch) {
      try {
        for (const p of await watch.extraProjects(reader, startedAt)) if (!found.has(p.freelancerProjectId)) found.set(p.freelancerProjectId, p);
      } catch (err) {
        logger.warn({ err: err instanceof FlnError ? { message: err.message, status: err.status, code: err.errorCode } : err }, "the extra project search failed; the poll goes on");
      }
    }
    progress.returned = found.size;
    progress.malformed = malformed;
    progress.rateRemaining = reader.lowestRemaining;
    if (malformed) logger.warn({ malformed }, "some search results did not match the expected shape and were skipped");

    const observedSince = await this.deps.repo.lastOkStartedAt(this.deps.db);
    const synced = await this.deps.projects.syncFromSearch([...found.values()].sort((a, b) => a.freelancerProjectId - b.freelancerProjectId), {
      now: startedAt,
      maxAgeSeconds: settings.maxProjectAgeSeconds,
      observedSince,
    });
    if (watch) await watch.observe([...found.values()], startedAt).catch((err: unknown) => logger.error({ err }, "could not record what the project watch found"));
    const fresh = synced.inserted;
    progress.newProjects = fresh.length;
    progress.staleProjects = fresh.filter((p) => p.stale).length;

    // ---- stage 1 -----------------------------------------------------------------------------------------------
    const stage1 = await this.deps.matching.stage1(fresh, profiles, startedAt, settings.maxProjectAgeSeconds);
    progress.evaluations = stage1.evaluated;

    // ---- details and stage 2 -----------------------------------------------------------------------------------
    const { wouldBid, refreshedProjectIds: detailUpdated } = await this.resolvePending(reader, profiles, startedAt);
    progress.wouldBid = wouldBid.length;
    progress.pending = await this.deps.matching.countPending();

    if (wouldBid.length) {
      for (const e of wouldBid) logger.info({ accountId: e.accountId, projectId: e.freelancerProjectId, title: sanitizeText(e.title, 70) }, "project matched");
      // A listener failure must not undo the poll: the decisions are stored, and the reconciler picks up anything missed.
      await this.listener.onWouldBid(wouldBid).catch((err: unknown) => logger.error({ err }, "a decision listener failed"));
    }

    const liveIds = [...new Set([...synced.refreshedIds, ...detailUpdated])];
    if (liveIds.length && this.listener.onProjectsUpdated) {
      await this.listener.onProjectsUpdated(liveIds).catch((err: unknown) => logger.error({ err }, "a project-update listener failed"));
    }

    return {
      outcome: "ok",
      accountId,
      tokenSource: source,
      returned: found.size,
      newProjects: fresh.length,
      staleProjects: progress.staleProjects,
      malformed,
      evaluations: stage1.evaluated,
      wouldBid: wouldBid.length,
      pending: progress.pending,
      rateRemaining: reader.lowestRemaining,
      durationMs: 0,
      searchTruncated,
    };
  }

  /** Fetches details for pending projects in batches and decides them. A failed batch leaves its projects pending. */
  private async resolvePending(
    reader: FreelancerReader,
    profiles: readonly MatchProfile[],
    now: Date,
  ): Promise<{ wouldBid: WouldBidEvent[]; refreshedProjectIds: number[] }> {
    const { settings } = this.deps;
    const pending = await this.deps.matching.pendingProjects(now, settings.maxProjectAgeSeconds, 200);
    const events: WouldBidEvent[] = [];
    const refreshedProjectIds: number[] = [];
    for (const batch of chunk(pending, settings.detailsBatch)) {
      const details = await fetchProjectDetails(reader, batch.map((p) => p.freelancerProjectId));
      for (const p of batch) {
        const d = details.get(p.freelancerProjectId);
        if (!d) continue; // not returned: stays pending, retried next poll until it ages out
        // No client section means nothing trustworthy to store: stage 2 then skips with NO_CLIENT_INFO.
        const client = d.client ? await this.deps.projects.saveClient(p.projectId, d.client, d.upgrades) : null;
        if (client) refreshedProjectIds.push(p.projectId);
        const decided = await this.deps.matching.stage2(p.projectId, client, profiles);
        const facts = (await this.deps.projects.facts([p.projectId]))[0];
        for (const row of decided) {
          if (row.decision === "would_bid" && facts) {
            events.push({ evaluationId: row.id, accountId: row.accountId, projectId: p.projectId, freelancerProjectId: p.freelancerProjectId, title: facts.title, postedAt: facts.postedAt });
          } else if (row.decision === "skip") {
            this.deps.logger.debug({ accountId: row.accountId, projectId: p.freelancerProjectId, reasons: row.reasons.map((r) => r.code) }, "project skipped");
          }
        }
      }
    }
    return { wouldBid: events, refreshedProjectIds };
  }

  /**
   * The system client when one is configured, and only that: no fallback, so a rejected system token is seen and fixed
   * instead of quietly spending a person's budget. Without one, the first watched account whose token works makes the calls
   * (an expired token pauses its account and the next one is tried).
   */
  private async pollReader(profiles: readonly MatchProfile[]): Promise<{ accountId: number | null; reader: FreelancerReader; source: "system" | "account" }> {
    if (this.deps.systemReader) return { accountId: null, reader: this.deps.systemReader, source: "system" };
    for (const profile of profiles) {
      try {
        return { accountId: profile.accountId, reader: await this.deps.accounts.readerFor(profile.accountId), source: "account" };
      } catch (err) {
        if (!(err instanceof PreconditionFailedError)) throw err;
        this.deps.logger.warn({ accountId: profile.accountId }, "skipping an account with no usable token for polling");
      }
    }
    throw new FlnError("no watched account has a usable token", { retryable: false, fatal: true });
  }

  /** Deletes old projects (their evaluations and client info go with them) and old poll history. */
  async housekeeping(): Promise<{ projects: number; pollRuns: number }> {
    const now = this.now();
    const projects = await this.deps.projects.purge(this.deps.settings.retentionDays, now);
    const pollRuns = await this.deps.repo.deleteStartedBefore(this.deps.db, new Date(now.getTime() - 7 * 86_400_000));
    await this.deps.watch?.purge(now);
    if (projects || pollRuns) this.deps.logger.info({ projects, pollRuns }, "housekeeping removed old rows");
    return { projects, pollRuns };
  }

  recentRuns(limit: number) {
    return this.deps.repo.recent(this.deps.db, limit);
  }
}
