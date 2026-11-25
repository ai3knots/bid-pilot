import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import { listingOf, projectLink } from "./projects.present.js";
import type { ProjectsService } from "./projects.service.js";
import type { FeedDecision, ListingType, LookupItem } from "./projects.types.js";

/** The shape the API returns for one feed entry. Internal ids and raw flags stay inside. */
function present(item: LookupItem) {
  const { project: p, client: c, evaluation: e } = item;
  const listing = listingOf(p, c);
  return {
    id: p.id,
    freelancerProjectId: p.freelancerProjectId,
    title: p.title,
    description: p.description,
    type: p.type,
    /** Alias for SPA Search Projects (same as `type`). */
    projectType: p.type,
    postedAt: p.postedAt.toISOString(),
    currency: p.currencyCode,
    budget: { min: p.budgetMin, max: p.budgetMax },
    skills: p.skills,
    bidCount: p.bidCount,
    bidAvg: p.bidAvg,
    seoUrl: p.seoUrl,
    link: projectLink(p.seoUrl),
    language: p.language,
    listing,
    sealed: listing.sealed,
    client: c && {
      country: c.countryCode,
      countryName: c.countryName,
      city: c.city,
      paymentVerified: c.paymentVerified,
      emailVerified: c.emailVerified,
      depositMade: c.depositMade,
      identityVerified: c.identityVerified,
      rating: c.rating,
      reviewCount: c.reviewCount,
    },
    // Null when the account never had this project evaluated (only possible in a lookup).
    decision: e?.decision ?? null,
    stage: e?.stage ?? null,
    reasons: e?.reasons ?? [],
    bidState: e?.bidState ?? null,
    myBid: item.myBid
      ? { id: item.myBid.bidId, bidId: item.myBid.bidId, status: item.myBid.status, source: item.myBid.source }
      : null,
    suggested: item.suggested,
    aiEligible: item.aiEligible,
  };
}

export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  lookup = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { link: string }>(res);
    const result = await this.service.lookup(getAccount(res).id, query.link);
    sendData(res, {
      found: result.found,
      hint: result.hint,
      project: result.item && present(result.item),
      report: result.report,
    });
  };

  feed = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<
      unknown,
      { limit: number; cursor?: string; decision?: FeedDecision; projectType?: "fixed" | "hourly"; listing?: ListingType[]; q?: string; aiMismatch?: boolean }
    >(res);
    const account = getAccount(res);
    const page = await this.service.feed(account.id, { ...query, hideExcluded: !account.showExcludedSkillsInSearch });
    sendData(res, page.items.map(present), { nextCursor: page.nextCursor });
  };
}
