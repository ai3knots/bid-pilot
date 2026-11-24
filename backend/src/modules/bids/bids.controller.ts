import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { BidsService, Preview } from "./bids.service.js";

function presentPreview(p: Preview) {
  const { project, client, evaluation, plan } = p;
  return {
    sent: p.sent,
    alreadyBid: p.alreadyBid,
    project: {
      id: project.id,
      freelancerProjectId: project.freelancerProjectId,
      title: project.title,
      type: project.type,
      currency: project.currencyCode,
      budget: { min: project.budgetMin, max: project.budgetMax },
      postedAt: project.postedAt.toISOString(),
    },
    client: client && { country: client.countryCode, paymentVerified: client.paymentVerified, rating: client.rating },
    decision: evaluation && { decision: evaluation.decision, stage: evaluation.stage, reasons: evaluation.reasons, bidState: evaluation.bidState },
    plan: plan.ok
      ? {
          ok: true as const,
          amount: plan.amount,
          amountUsd: plan.amountUsd,
          currency: project.currencyCode,
          periodDays: plan.periodDays,
          priceSource: plan.priceSource,
          periodSource: plan.periodSource,
          clamped: plan.clamped,
          allowedRange: plan.allowedRange,
          suggestedByFreelancer: plan.suggestedByFreelancer,
          skill: plan.skill,
          proposal: { text: plan.text, words: plan.text.trim().split(/\s+/).length, kind: plan.kind },
          quality: plan.quality,
          wouldSend: plan.quality.ok && evaluation?.decision === "would_bid" && !p.alreadyBid,
        }
      : { ok: false as const, reason: plan.reason, detail: plan.detail },
  };
}

export class BidsController {
  constructor(private readonly service: BidsService) {}

  history = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { limit: number; cursor?: string }>(res);
    const page = await this.service.history(getAccount(res).id, query);
    sendData(res, page.items, { nextCursor: page.nextCursor });
  };

  allowance = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.allowance(getAccount(res)));
  };

  preview = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<{ projectId: number }>(res);
    sendData(res, presentPreview(await this.service.preview(getAccount(res), params.projectId)));
  };
}
