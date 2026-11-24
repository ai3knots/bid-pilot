import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { ProjectsService } from "./projects.service.js";
import type { FeedDecision, FeedItem } from "./projects.types.js";

/** The shape the API returns for one feed entry. Internal ids and raw flags stay inside. */
function present(item: FeedItem) {
  const { project: p, client: c, evaluation: e } = item;
  return {
    id: p.id,
    freelancerProjectId: p.freelancerProjectId,
    title: p.title,
    description: p.description,
    type: p.type,
    postedAt: p.postedAt.toISOString(),
    currency: p.currencyCode,
    budget: { min: p.budgetMin, max: p.budgetMax },
    skills: p.skills,
    bidCount: p.bidCount,
    bidAvg: p.bidAvg,
    client: c && {
      country: c.countryCode,
      paymentVerified: c.paymentVerified,
      emailVerified: c.emailVerified,
      depositMade: c.depositMade,
      identityVerified: c.identityVerified,
      rating: c.rating,
    },
    decision: e.decision,
    stage: e.stage,
    reasons: e.reasons,
    bidState: e.bidState,
  };
}

export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  feed = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { limit: number; cursor?: string; decision?: FeedDecision }>(res);
    const account = getAccount(res);
    const page = await this.service.feed(account.id, { ...query, hideExcluded: !account.showExcludedSkillsInSearch });
    sendData(res, page.items.map(present), { nextCursor: page.nextCursor });
  };
}
