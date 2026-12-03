import type { Request, Response } from "express";
import { ValidationError } from "../../shared/errors/appError.js";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import { XLSX_MEDIA_TYPE } from "../../infra/files/xlsx.js";
import { idempotencyKey } from "./bids.dto.js";
import type { ManualBidInput, ManualBidService } from "./bids.manual.js";
import type { ProposalMode } from "./bids.planner.js";
import type { BidsService, Preview } from "./bids.service.js";
import type { BidFilter, BidMode, BidState } from "./bids.state.js";
import type { BidSettingsPatch, DateRange } from "./bids.types.js";

function presentPreview(p: Preview) {
  const { project, client, evaluation, plan } = p;
  return {
    sent: p.sent,
    alreadyBid: p.alreadyBid,
    /** The Freelancer profile a bid on this project would be linked to, or null. */
    profile: p.profile,
    /** True when a bid made now would be sent as a sealed bid (the account's Sealed Bids setting). */
    sealed: p.sealed,
    project: {
      id: project.id,
      freelancerProjectId: project.freelancerProjectId,
      title: project.title,
      type: project.type,
      currency: project.currencyCode,
      budget: { min: project.budgetMin, max: project.budgetMax },
      postedAt: project.postedAt.toISOString(),
    },
    client: client && {
      country: client.countryCode,
      city: client.city,
      paymentVerified: client.paymentVerified,
      rating: client.rating,
      reviewCount: client.reviewCount,
    },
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
          // For an AI proposal: which model wrote it, how many drafts it took (a second one when the first failed the quality guard) and what they cost. When AI was tried and failed, why the bid fell back (FR-060).
          ai: plan.ai ? { model: plan.ai.model, inputTokens: plan.ai.inputTokens, outputTokens: plan.ai.outputTokens, drafts: plan.ai.drafts ?? 1 } : null,
          fallback: plan.fallback ?? null,
          quality: plan.quality,
          wouldSend: plan.quality.ok && evaluation?.decision === "would_bid" && !p.alreadyBid,
        }
      : { ok: false as const, reason: plan.reason, detail: plan.detail },
  };
}

interface RangeQuery {
  from?: string;
  to?: string;
  tz: string;
}
/** The range the person asked for, or undefined when they asked for none (the validator guarantees from and to come together). */
const rangeOf = (q: RangeQuery): DateRange | undefined => (q.from !== undefined && q.to !== undefined ? { from: q.from, to: q.to, tz: q.tz } : undefined);

interface NarrowQuery extends RangeQuery {
  status?: BidState;
  mode?: BidMode;
  q?: string;
}
/** The filter the person chose: dates, one state, who made the bid, a search. */
const filterOf = (q: NarrowQuery): BidFilter => ({ range: rangeOf(q), state: q.status, mode: q.mode, q: q.q });

export class BidsController {
  constructor(
    private readonly service: BidsService,
    private readonly manual: ManualBidService,
  ) {}

  history = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, NarrowQuery & { limit: number; cursor?: string }>(res);
    const page = await this.service.history(getAccount(res).id, { limit: query.limit, cursor: query.cursor, filter: filterOf(query) });
    sendData(res, page.items, { nextCursor: page.nextCursor, total: page.total });
  };

  /** Counts per state, sealed and AI bids, and the average amount, for the same dates, mode and search as the history. */
  summary = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, Omit<NarrowQuery, "status">>(res);
    sendData(res, await this.service.summary(getAccount(res).id, filterOf(query)));
  };

  /** The bids of a range as an .xlsx file. The file name is built from the validated dates only. */
  export = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { from: string; to: string; tz: string; status?: BidState | "all"; mode?: BidMode; q?: string }>(res);
    const range = { from: query.from, to: query.to, tz: query.tz };
    const { bytes } = await this.service.exportSpreadsheet(getAccount(res).id, { range, mode: query.mode, q: query.q }, query.status);
    res.setHeader("Content-Type", XLSX_MEDIA_TYPE);
    res.setHeader("Content-Disposition", `attachment; filename="bids-${query.from}-to-${query.to}.xlsx"`);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(bytes);
  };

  stats = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, RangeQuery>(res);
    sendData(res, await this.service.stats(getAccount(res).id, { range: rangeOf(query), tz: query.tz }));
  };

  detail = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<{ id: number }>(res);
    sendData(res, await this.service.detail(getAccount(res).id, params.id));
  };

  getSettings = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.getSettings(getAccount(res).id));
  };

  updateSettings = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, BidSettingsPatch>(res);
    sendData(res, await this.service.updateSettings(getAuth(res).userId, getAccount(res).id, body));
  };

  ndaSigner = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, { signer: await this.service.ndaSigner(getAccount(res).id) });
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
    sendData(res, { bid: result.bid, simulated: result.simulated, replayed: result.replayed, nda: result.nda ?? null }, {}, result.replayed ? 200 : 201);
  };
}
