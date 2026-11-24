import type { Request, Response } from "express";
import { ValidationError } from "../../shared/errors/appError.js";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import { idempotencyKey } from "./bids.dto.js";
import type { ManualBidInput, ManualBidService } from "./bids.manual.js";
import type { ProposalMode } from "./bids.planner.js";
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
          // For an AI proposal: which model wrote it and what it cost. When AI was tried and failed, why the bid fell back (FR-060).
          ai: plan.ai ? { model: plan.ai.model, inputTokens: plan.ai.inputTokens, outputTokens: plan.ai.outputTokens } : null,
          fallback: plan.fallback ?? null,
          quality: plan.quality,
          wouldSend: plan.quality.ok && evaluation?.decision === "would_bid" && !p.alreadyBid,
        }
      : { ok: false as const, reason: plan.reason, detail: plan.detail },
  };
}

export class BidsController {
  constructor(
    private readonly service: BidsService,
    private readonly manual: ManualBidService,
  ) {}

  history = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { limit: number; cursor?: string }>(res);
    const page = await this.service.history(getAccount(res).id, query);
    sendData(res, page.items, { nextCursor: page.nextCursor });
  };

  allowance = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.allowance(getAccount(res)));
  };

  preview = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ projectId: number }, unknown, { skillId?: number; mode?: ProposalMode }>(res);
    sendData(res, presentPreview(await this.service.preview(getAccount(res), params.projectId, body)));
  };

  /** Place Bid, a skill link, or Customize. Answers 201 with the bid; a repeated Idempotency-Key answers 200 with the same bid. */
  place = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ projectId: number }, unknown, ManualBidInput>(res);
    const header = req.header("idempotency-key");
    let key: string | undefined;
    if (header !== undefined) {
      const parsed = idempotencyKey.safeParse(header);
      if (!parsed.success) throw new ValidationError([{ path: "Idempotency-Key", message: parsed.error.issues[0]?.message ?? "is not valid" }]);
      key = parsed.data;
    }
    const result = await this.manual.place(getAuth(res).userId, getAccount(res), params.projectId, body, key);
    sendData(res, { bid: result.bid, simulated: result.simulated, replayed: result.replayed }, {}, result.replayed ? 200 : 201);
  };
}
