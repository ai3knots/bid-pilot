import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { numberToNumeric } from "../../shared/domain/money.js";
import { bidAttempts, bids } from "./bids.schema.js";
import type { BidRecord, BidStatus, NewBid } from "./bids.types.js";

const num = (v: number | null): string | null => (v === null ? null : numberToNumeric(v));

export class BidsRepository {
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

  /** Bids really placed since a moment, for the monthly allowance. Simulated bids never count: they used nothing. */
  async countPlacedSince(exec: Executor, accountId: number, since: Date): Promise<number> {
    const [row] = await exec
      .select({ n: sql<number>`count(*)::int` })
      .from(bids)
      .where(and(eq(bids.accountId, accountId), eq(bids.status, "placed"), gte(bids.placedAt, since)));
    return row?.n ?? 0;
  }

  /** Newest first, keyset-paginated on (created_at, id). */
  async list(exec: Executor, accountId: number, limit: number, after?: { createdAt: Date; id: number }): Promise<BidRecord[]> {
    return exec
      .select()
      .from(bids)
      .where(and(eq(bids.accountId, accountId), after ? sql`(${bids.createdAt}, ${bids.id}) < (${after.createdAt.toISOString()}::timestamptz, ${after.id})` : undefined))
      .orderBy(desc(bids.createdAt), desc(bids.id))
      .limit(limit + 1);
  }

  /** Reservations left `pending` for too long: the process died between reserving and recording the outcome. */
  async stalePending(exec: Executor, olderThan: Date): Promise<BidRecord[]> {
    return exec.select().from(bids).where(and(eq(bids.status, "pending"), lt(bids.createdAt, olderThan)));
  }
}
