import type { Db } from "../../infra/db/client.js";
import { fetchMyBids, type FlnMyBid } from "../../infra/freelancer/projectsApi.js";
import type { Logger } from "../../infra/logging/logger.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { ProfileNames } from "../profiles/index.js";
import type { BidsRepository } from "./bids.repository.js";

/** The most recent bids read from Freelancer on each pass. Older history is not imported. */
export const BIDS_PER_PASS = 50;
/** A bid younger than this is never called vanished: give Freelancer time to list it. */
const VANISH_GRACE_MS = 10 * 60_000;
/** With a short list, how far back local bids are checked against it. */
const VANISH_LOOKBACK_MS = 30 * 86_400_000;

export interface ImportSummary {
  seen: number;
  imported: number;
  malformed: number;
  /** BidPilot-placed bids newly found missing from the account's bid list on Freelancer. */
  vanished: number;
}

/**
 * Which of BidPilot's own placed bids the list from Freelancer proves are gone. Pure. The list holds the newest `limit` bids:
 * when it is full it says nothing about bids older than its oldest entry, so only newer ones are judged; when it is short it is
 * the whole history. A bid the bidder retracted is still on Freelancer, so it is not gone. Returns the ids to mark vanished and
 * the ids to clear (marked before, listed again now).
 */
export function judgeVanished(input: {
  listed: readonly Pick<FlnMyBid, "bidId" | "submittedAt">[];
  retractedBidIds: readonly number[];
  entries: number;
  limit: number;
  mine: readonly { id: number; freelancerBidId: number; placedAt: Date; vanishedAt: Date | null }[];
  now: Date;
}): { vanish: number[]; reappeared: number[] } {
  const present = new Set([...input.listed.map((b) => b.bidId), ...input.retractedBidIds]);
  const full = input.entries >= input.limit;
  const oldest = input.listed.length ? Math.min(...input.listed.map((b) => b.submittedAt.getTime())) : null;
  const vanish: number[] = [];
  const reappeared: number[] = [];
  for (const bid of input.mine) {
    if (present.has(bid.freelancerBidId)) {
      if (bid.vanishedAt !== null) reappeared.push(bid.id);
      continue;
    }
    if (bid.vanishedAt !== null) continue; // already marked
    if (input.now.getTime() - bid.placedAt.getTime() < VANISH_GRACE_MS) continue;
    // A full list covers only bids at least as new as its oldest entry (a minute of slack for clock differences).
    if (full && (oldest === null || bid.placedAt.getTime() < oldest + 60_000)) continue;
    vanish.push(bid.id);
  }
  return { vanish, reappeared };
}

/**
 * Which of BidPilot's own placed bids Freelancer holds with a different `sealed` flag than the one recorded. Pure. The list is the
 * truth: a bid asked to be sealed that Freelancer holds open is recorded open, and the other way round.
 */
export function judgeSealed(input: { listed: readonly Pick<FlnMyBid, "bidId" | "sealed">[]; mine: readonly { id: number; freelancerBidId: number; sealed: boolean }[] }): { nowSealed: number[]; nowOpen: number[] } {
  const byId = new Map(input.listed.map((b) => [b.bidId, b.sealed]));
  const nowSealed: number[] = [];
  const nowOpen: number[] = [];
  for (const bid of input.mine) {
    const actual = byId.get(bid.freelancerBidId);
    if (actual === undefined || actual === bid.sealed) continue;
    (actual ? nowSealed : nowOpen).push(bid.id);
  }
  return { nowSealed, nowOpen };
}

/**
 * Which of BidPilot's own placed bids the bidder has retracted, and which marked ones are active again. Pure. A retracted bid is
 * still listed by Freelancer (flagged), which is why it is not "vanished"; it is shown as withdrawn instead.
 */
export function judgeWithdrawn(input: {
  listed: readonly Pick<FlnMyBid, "bidId">[];
  retractedBidIds: readonly number[];
  mine: readonly { id: number; freelancerBidId: number; withdrawnAt: Date | null }[];
}): { withdraw: number[]; reinstated: number[] } {
  const retracted = new Set(input.retractedBidIds);
  const active = new Set(input.listed.map((b) => b.bidId));
  return {
    withdraw: input.mine.filter((m) => m.withdrawnAt === null && retracted.has(m.freelancerBidId)).map((m) => m.id),
    reinstated: input.mine.filter((m) => m.withdrawnAt !== null && active.has(m.freelancerBidId) && !retracted.has(m.freelancerBidId)).map((m) => m.id),
  };
}

/**
 * Brings in the bids an account made directly on freelancer.com, so the history can show them as "Custom Bid" beside the
 * ones BidPilot placed (PRD FR-152). Read-only on Freelancer: one list call per account per pass, from the "list_bids" budget.
 * A bid BidPilot already has a row for is left exactly as it is, and imported bids never count toward the monthly allowance.
 */
export class ExternalBidImporter {
  constructor(
    private readonly db: Db,
    private readonly repo: BidsRepository,
    private readonly accounts: AccountsService,
    private readonly logger: Logger,
    /** Names the account's synced profiles, so an imported bid can show which one it was made with. */
    private readonly profiles?: ProfileNames,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async importFor(account: AccountRecord): Promise<ImportSummary> {
    const reader = await this.accounts.readerFor(account.id);
    const { bids, malformed, retractedBidIds, entries } = await fetchMyBids(reader, { bidderId: account.freelancerUserId, limit: BIDS_PER_PASS });
    const names = this.profiles ? await this.profiles.names(account.id) : new Map<number, string>();
    let imported = 0;
    for (const b of bids) {
      if (!(b.amount > 0)) continue; // the table only holds bids with a price
      // A profile that is not synced (or is the default one) still shows, by its number, rather than being dropped.
      const profile = b.profileId ? { freelancerProfileId: b.profileId, name: names.get(b.profileId) ?? `Profile #${b.profileId}` } : null;
      const added = await this.repo.insertExternal(this.db, {
        accountId: account.id,
        freelancerProjectId: b.freelancerProjectId,
        freelancerBidId: b.bidId,
        projectTitle: sanitizeText(b.project?.title ?? "", 200) || `Project ${b.freelancerProjectId}`,
        projectPostedAt: b.project?.postedAt ?? b.submittedAt,
        currencyCode: b.project?.currencyCode ?? "USD",
        budgetMin: b.project?.budget.min ?? null,
        budgetMax: b.project?.budget.max ?? null,
        projectType: b.project?.type ?? "fixed",
        projectSeoUrl: b.project?.seoUrl ?? null,
        sealed: b.sealed,
        amount: b.amount,
        periodDays: Math.min(365, b.periodDays),
        description: b.description.slice(0, 10_000),
        placedAt: b.submittedAt,
        profile,
      });
      if (added) imported++;
      else if (profile) await this.repo.setExternalProfile(this.db, account.id, b.freelancerProjectId, profile);
    }
    // An entry that could not be read might have been one of ours, so a pass with unreadable entries judges nothing.
    const vanished = malformed ? 0 : await this.reconcileVanished(account, bids, retractedBidIds, entries);
    return { seen: bids.length, imported, malformed, vanished };
  }

  /**
   * Marks the bids BidPilot placed that Freelancer no longer lists. Freelancer deletes the bids of a project it deletes (seen live
   * 2026-11-30: three of seven placed bids were gone), and nothing else tells BidPilot, so history would keep showing them as
   * placed. A marked bid stays in the history, flagged; it is cleared again if the bid reappears. Uses the list this pass already
   * read, so it costs no extra call.
   */
  private async reconcileVanished(account: AccountRecord, listed: readonly FlnMyBid[], retractedBidIds: readonly number[], entries: number): Promise<number> {
    const now = this.now();
    const full = entries >= BIDS_PER_PASS;
    const oldest = listed.length ? Math.min(...listed.map((b) => b.submittedAt.getTime())) : null;
    // Nothing to judge against: a full list that held only withdrawn bids.
    if (full && oldest === null) return 0;
    const since = new Date(full && oldest !== null ? oldest : now.getTime() - VANISH_LOOKBACK_MS);
    const mine = await this.repo.placedWithFreelancerIdSince(this.db, account.id, since);
    const { vanish, reappeared } = judgeVanished({ listed, retractedBidIds, entries, limit: BIDS_PER_PASS, mine, now });
    await this.repo.markVanished(this.db, reappeared, null);
    await this.repo.markVanished(this.db, vanish, now);
    const { withdraw, reinstated: active } = judgeWithdrawn({ listed, retractedBidIds, mine });
    await this.repo.markWithdrawn(this.db, active, null);
    await this.repo.markWithdrawn(this.db, withdraw, now);
    const { nowSealed, nowOpen } = judgeSealed({ listed, mine });
    await this.repo.setSealed(this.db, nowSealed, true);
    await this.repo.setSealed(this.db, nowOpen, false);
    if (nowSealed.length || nowOpen.length) this.logger.info({ accountId: account.id, nowSealed: nowSealed.length, nowOpen: nowOpen.length }, "bids' sealed flags updated to what Freelancer holds");
    for (const id of vanish) {
      const bid = mine.find((m) => m.id === id);
      await this.audit?.record({ accountId: account.id, action: "bid.vanished", details: { bidId: id, freelancerBidId: bid?.freelancerBidId ?? null } });
    }
    if (vanish.length) this.logger.info({ accountId: account.id, vanished: vanish.length }, "bids placed by BidPilot are no longer on Freelancer (their projects were deleted)");
    return vanish.length;
  }

  /**
   * Every account that can bid right now. One account's failure (a token Freelancer no longer accepts, a limit) is logged and
   * does not stop the others.
   */
  async importAll(): Promise<{ accounts: number; imported: number; failed: number; vanished: number }> {
    const total = { accounts: 0, imported: 0, failed: 0, vanished: 0 };
    for (const account of await this.accounts.listActive()) {
      total.accounts++;
      try {
        const r = await this.importFor(account);
        total.imported += r.imported;
        total.vanished += r.vanished;
        if (r.malformed) this.logger.warn({ accountId: account.id, malformed: r.malformed }, "some of the account's bids could not be read");
      } catch (err) {
        total.failed++;
        this.logger.warn({ accountId: account.id, err: { message: (err as Error).message } }, "could not import the account's bids from Freelancer");
      }
    }
    return total;
  }
}
