import { and, desc, eq, gte, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { numberToNumeric } from "../../shared/domain/money.js";
import { bidAttempts, bidSettings, bids } from "./bids.schema.js";
import { withinRange } from "../../infra/db/dateRange.js";
import type { BidRecord, BidSettings, BidStatus, DateRange, NewBid } from "./bids.types.js";

const num = (v: number | null): string | null => (v === null ? null : numberToNumeric(v));

/** The bids created on those calendar dates in that time zone. */
const within = (r: DateRange): SQL => withinRange(bids.createdAt, r);

/** A bid read back from Freelancer that BidPilot did not place. */
export interface ExternalBidRow {
  accountId: number;
  freelancerProjectId: number;
  freelancerBidId: number;
  projectTitle: string;
  projectPostedAt: Date;
  currencyCode: string;
  budgetMin: number | null;
  budgetMax: number | null;
  projectType: string;
  projectSeoUrl: string | null;
  sealed: boolean;
  amount: number;
  periodDays: number;
  description: string;
  placedAt: Date;
  /** The profile the bid was made with, when Freelancer says so. */
  profile?: { freelancerProfileId: number; name: string } | null;
}

/** One day of the stats: counts of bids BidPilot or the person made (placed or simulated), split by how they were made. */
export interface DayStats {
  day: string;
  ai: number;
  basic: number;
  external: number;
  placed: number;
  simulated: number;
  inputTokens: number;
  outputTokens: number;
}

export class BidsRepository {
  /** The account's bid settings; the defaults (nothing sealed) when none were ever saved. */
  async getSettings(exec: Executor, accountId: number): Promise<BidSettings> {
    const [row] = await exec.select({ sealedBids: bidSettings.sealedBids }).from(bidSettings).where(eq(bidSettings.accountId, accountId)).limit(1);
    return { sealedBids: row?.sealedBids ?? false };
  }

  async saveSettings(exec: Executor, accountId: number, settings: BidSettings): Promise<void> {
    await exec
      .insert(bidSettings)
      .values({ accountId, sealedBids: settings.sealedBids })
      .onConflictDoUpdate({ target: bidSettings.accountId, set: { sealedBids: settings.sealedBids, updatedAt: new Date() } });
  }

  /**
   * Reserves the one bid an account may have on a project. Returns null when a bid that is pending, placed or simulated
   * already exists, which is how a redelivered job or a manual-plus-auto race is stopped: the unique index decides, not
   * application code. A `failed` bid is taken over instead (same row, same attempt history), so a retry is not blocked.
   */
  async reserve(exec: Executor, b: NewBid): Promise<BidRecord | null> {
    const values = {
      accountId: b.accountId,
      projectId: b.projectId,
      freelancerProjectId: b.freelancerProjectId,
      projectTitle: b.projectTitle,
      projectPostedAt: b.projectPostedAt,
      currencyCode: b.currencyCode,
      budgetMin: num(b.budgetMin),
      budgetMax: num(b.budgetMax),
      projectType: b.projectType,
      projectSummary: b.projectSummary,
      projectSkills: b.projectSkills,
      projectSeoUrl: b.projectSeoUrl,
      clientCountry: b.clientCountry,
      clientCity: b.clientCity,
      clientRating: num(b.clientRating),
      clientReviewCount: b.clientReviewCount,
      sealed: b.sealed ?? false,
      freelancerProfileId: b.profile?.freelancerProfileId ?? null,
      profileName: b.profile?.name ?? null,
      avgBidAtBid: num(b.avgBidAtBid),
      bidCountAtBid: b.bidCountAtBid,
      source: b.source,
      kind: b.kind,
      amount: numberToNumeric(b.amount),
      periodDays: b.periodDays,
      description: b.description,
      templateIds: b.templateIds,
      aiTemplateId: b.ai?.templateId ?? null,
      aiModel: b.ai?.model ?? null,
      aiInputTokens: b.ai?.inputTokens ?? null,
      aiOutputTokens: b.ai?.outputTokens ?? null,
      status: "pending" as const,
    };
    const [row] = await exec
      .insert(bids)
      .values(values)
      .onConflictDoUpdate({
        target: [bids.accountId, bids.freelancerProjectId],
        set: { ...values, errorCode: null, freelancerBidId: null, placedAt: null },
        setWhere: eq(bids.status, "failed"),
      })
      .returning();
    return row ?? null;
  }

  async find(exec: Executor, accountId: number, freelancerProjectId: number): Promise<BidRecord | null> {
    const [row] = await exec.select().from(bids).where(and(eq(bids.accountId, accountId), eq(bids.freelancerProjectId, freelancerProjectId))).limit(1);
    return row ?? null;
  }

  async findById(exec: Executor, id: number): Promise<BidRecord | null> {
    const [row] = await exec.select().from(bids).where(eq(bids.id, id)).limit(1);
    return row ?? null;
  }

  async finish(exec: Executor, id: number, outcome: { status: BidStatus; freelancerBidId?: number | null | undefined; errorCode?: string | null | undefined; placedAt?: Date | null | undefined }): Promise<void> {
    await exec.update(bids).set(compact(outcome)).where(eq(bids.id, id));
  }

  async addAttempt(
    exec: Executor,
    a: { bidId: number; durationMs: number; httpStatus: number | null; errorCode: string | null; retryable: boolean; outcome: "success" | "simulated" | "retry" | "skip" | "failed" },
  ): Promise<number> {
    const [{ n } = { n: 0 }] = await exec.select({ n: sql<number>`count(*)::int` }).from(bidAttempts).where(eq(bidAttempts.bidId, a.bidId));
    await exec.insert(bidAttempts).values({ ...a, attemptNo: n + 1 });
    return n + 1;
  }

  async attemptCount(exec: Executor, bidId: number): Promise<number> {
    const [row] = await exec.select({ n: sql<number>`count(*)::int` }).from(bidAttempts).where(eq(bidAttempts.bidId, bidId));
    return row?.n ?? 0;
  }

  async recentTexts(exec: Executor, accountId: number, limit: number): Promise<string[]> {
    const rows = await exec
      .select({ description: bids.description })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), sql`${bids.status} in ('placed', 'simulated')`))
      .orderBy(desc(bids.createdAt))
      .limit(limit);
    return rows.map((r) => r.description);
  }

  /**
   * Stores a bid that was placed directly on freelancer.com. It never replaces a bid BidPilot already has for the project
   * (the unique key decides), so what BidPilot recorded about its own bid is never overwritten by a copy read back.
   * Returns whether a row was added.
   */
  async insertExternal(exec: Executor, b: ExternalBidRow): Promise<boolean> {
    const rows = await exec
      .insert(bids)
      .values({
        accountId: b.accountId,
        projectId: null,
        freelancerProjectId: b.freelancerProjectId,
        projectTitle: b.projectTitle,
        projectPostedAt: b.projectPostedAt,
        currencyCode: b.currencyCode,
        budgetMin: num(b.budgetMin),
        budgetMax: num(b.budgetMax),
        projectType: b.projectType,
        projectSeoUrl: b.projectSeoUrl,
        sealed: b.sealed,
        freelancerProfileId: b.profile?.freelancerProfileId ?? null,
        profileName: b.profile?.name ?? null,
        source: "external",
        kind: "basic",
        amount: numberToNumeric(b.amount),
        periodDays: b.periodDays,
        description: b.description,
        status: "placed",
        freelancerBidId: b.freelancerBidId,
        placedAt: b.placedAt,
        createdAt: b.placedAt,
      })
      .onConflictDoNothing({ target: [bids.accountId, bids.freelancerProjectId] })
      .returning({ id: bids.id });
    return rows.length > 0;
  }

  /**
   * Fills in the profile of a bid read back from Freelancer when it was imported without one, or with a placeholder name because
   * the profile had not been synced yet. Only imported bids are touched: a bid BidPilot made keeps what BidPilot recorded.
   */
  async setExternalProfile(exec: Executor, accountId: number, freelancerProjectId: number, profile: { freelancerProfileId: number; name: string }): Promise<void> {
    await exec
      .update(bids)
      .set({ freelancerProfileId: profile.freelancerProfileId, profileName: profile.name })
      .where(
        and(
          eq(bids.accountId, accountId),
          eq(bids.freelancerProjectId, freelancerProjectId),
          eq(bids.source, "external"),
          sql`(${bids.freelancerProfileId} is null or ${bids.profileName} like 'Profile #%')`,
          sql`(${bids.freelancerProfileId} is distinct from ${profile.freelancerProfileId} or ${bids.profileName} is distinct from ${profile.name})`,
        ),
      );
  }

  /** The bids BidPilot placed (not read back from Freelancer) since a moment that have a Freelancer bid id, to check they still exist there. */
  async placedWithFreelancerIdSince(exec: Executor, accountId: number, since: Date): Promise<{ id: number; freelancerBidId: number; placedAt: Date; vanishedAt: Date | null }[]> {
    const rows = await exec
      .select({ id: bids.id, freelancerBidId: bids.freelancerBidId, placedAt: bids.placedAt, vanishedAt: bids.vanishedAt })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), eq(bids.status, "placed"), sql`${bids.source} <> 'external'`, isNotNull(bids.freelancerBidId), isNotNull(bids.placedAt), gte(bids.placedAt, since)));
    return rows.flatMap((r) => (r.freelancerBidId !== null && r.placedAt !== null ? [{ id: r.id, freelancerBidId: r.freelancerBidId, placedAt: r.placedAt, vanishedAt: r.vanishedAt }] : []));
  }

  async markVanished(exec: Executor, ids: readonly number[], at: Date | null): Promise<void> {
    if (!ids.length) return;
    await exec.update(bids).set({ vanishedAt: at }).where(inArray(bids.id, [...ids]));
  }

  /** Bids really placed since a moment, for the monthly allowance. Simulated bids never count: they used nothing. */
  async countPlacedSince(exec: Executor, accountId: number, since: Date): Promise<number> {
    const [row] = await exec
      .select({ n: sql<number>`count(*)::int` })
      .from(bids)
      // A bid placed by hand on freelancer.com is not "what BidPilot has placed": the allowance counts BidPilot's own.
      .where(and(eq(bids.accountId, accountId), eq(bids.status, "placed"), sql`${bids.source} <> 'external'`, gte(bids.placedAt, since)));
    return row?.n ?? 0;
  }

  /** Newest first, keyset-paginated on (created_at, id), optionally only the bids made on some calendar dates. */
  async list(exec: Executor, accountId: number, limit: number, after?: { createdAt: Date; id: number }, range?: DateRange): Promise<BidRecord[]> {
    return exec
      .select()
      .from(bids)
      .where(and(eq(bids.accountId, accountId), range ? within(range) : undefined, after ? sql`(${bids.createdAt}, ${bids.id}) < (${after.createdAt.toISOString()}::timestamptz, ${after.id})` : undefined))
      .orderBy(desc(bids.createdAt), desc(bids.id))
      .limit(limit + 1);
  }

  /** How many rows the history has for the account (every status, as the list does), optionally only those made on some calendar dates. */
  async count(exec: Executor, accountId: number, range?: DateRange): Promise<number> {
    const [row] = await exec
      .select({ n: sql<number>`count(*)::int` })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), range ? within(range) : undefined));
    return row?.n ?? 0;
  }

  /** Per calendar day (in the range's time zone): bids by kind and source, and AI tokens. Days with no bids are absent. */
  async dailyStats(exec: Executor, accountId: number, range: DateRange): Promise<DayStats[]> {
    // Grouped by position: the zone is a query parameter, so the same expression written twice would not be recognised as equal.
    return exec
      .select({
        day: sql<string>`to_char((${bids.createdAt} AT TIME ZONE ${range.tz})::date, 'YYYY-MM-DD')`,
        ai: sql<number>`(count(*) filter (where ${bids.source} <> 'external' and ${bids.kind} = 'ai'))::int`,
        basic: sql<number>`(count(*) filter (where ${bids.source} <> 'external' and ${bids.kind} = 'basic'))::int`,
        external: sql<number>`(count(*) filter (where ${bids.source} = 'external'))::int`,
        placed: sql<number>`(count(*) filter (where ${bids.status} = 'placed'))::int`,
        simulated: sql<number>`(count(*) filter (where ${bids.status} = 'simulated'))::int`,
        inputTokens: sql<number>`coalesce(sum(${bids.aiInputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${bids.aiOutputTokens}), 0)::int`,
      })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), sql`${bids.status} in ('placed', 'simulated')`, within(range)))
      .groupBy(sql`1`)
      .orderBy(sql`1`);
  }

  /** AI bids in the range by the model that wrote them. */
  async modelStats(exec: Executor, accountId: number, range: DateRange): Promise<{ model: string; count: number; inputTokens: number; outputTokens: number }[]> {
    const rows = await exec
      .select({
        model: bids.aiModel,
        count: sql<number>`count(*)::int`,
        inputTokens: sql<number>`coalesce(sum(${bids.aiInputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${bids.aiOutputTokens}), 0)::int`,
      })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), eq(bids.kind, "ai"), sql`${bids.status} in ('placed', 'simulated')`, within(range)))
      .groupBy(bids.aiModel)
      .orderBy(desc(sql`count(*)`), bids.aiModel);
    return rows.map((r) => ({ ...r, model: r.model ?? "unknown" }));
  }

  /** The bids made on some calendar dates (placed or simulated), newest first, for the spreadsheet. Fetches one more than `limit` so a caller can tell it was too many. */
  async listForExport(exec: Executor, accountId: number, range: DateRange, limit: number): Promise<BidRecord[]> {
    return exec
      .select()
      .from(bids)
      .where(and(eq(bids.accountId, accountId), sql`${bids.status} in ('placed', 'simulated')`, within(range)))
      .orderBy(desc(bids.createdAt), desc(bids.id))
      .limit(limit + 1);
  }

  /** Every try at sending one bid, oldest first. */
  async attemptsOf(exec: Executor, bidId: number): Promise<(typeof bidAttempts.$inferSelect)[]> {
    return exec.select().from(bidAttempts).where(eq(bidAttempts.bidId, bidId)).orderBy(bidAttempts.attemptNo);
  }

  /** Reservations left `pending` for too long: the process died between reserving and recording the outcome. */
  async stalePending(exec: Executor, olderThan: Date): Promise<BidRecord[]> {
    return exec.select().from(bids).where(and(eq(bids.status, "pending"), lt(bids.createdAt, olderThan)));
  }

  /** Retention purge for old bid rows; cascading deletes their `bid_attempts`. */
  async deleteCreatedBefore(exec: Executor, before: Date): Promise<number> {
    const deleted = await exec.delete(bids).where(lt(bids.createdAt, before)).returning({ id: bids.id });
    return deleted.length;
  }
}
