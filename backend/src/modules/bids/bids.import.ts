import type { Db } from "../../infra/db/client.js";
import { fetchMyBids } from "../../infra/freelancer/projectsApi.js";
import type { Logger } from "../../infra/logging/logger.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import type { ProfileNames } from "../profiles/index.js";
import type { BidsRepository } from "./bids.repository.js";

/** The most recent bids read from Freelancer on each pass. Older history is not imported. */
const BIDS_PER_PASS = 50;

export interface ImportSummary {
  seen: number;
  imported: number;
  malformed: number;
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
  ) {}

  async importFor(account: AccountRecord): Promise<ImportSummary> {
    const reader = await this.accounts.readerFor(account.id);
    const { bids, malformed } = await fetchMyBids(reader, { bidderId: account.freelancerUserId, limit: BIDS_PER_PASS });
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
    return { seen: bids.length, imported, malformed };
  }

  /**
   * Every account that can bid right now. One account's failure (a token Freelancer no longer accepts, a limit) is logged and
   * does not stop the others.
   */
  async importAll(): Promise<{ accounts: number; imported: number; failed: number }> {
    const total = { accounts: 0, imported: 0, failed: 0 };
    for (const account of await this.accounts.listActive()) {
      total.accounts++;
      try {
        const r = await this.importFor(account);
        total.imported += r.imported;
        if (r.malformed) this.logger.warn({ accountId: account.id, malformed: r.malformed }, "some of the account's bids could not be read");
      } catch (err) {
        total.failed++;
        this.logger.warn({ accountId: account.id, err: { message: (err as Error).message } }, "could not import the account's bids from Freelancer");
      }
    }
    return total;
  }
}
