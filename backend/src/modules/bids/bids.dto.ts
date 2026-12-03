import { z } from "zod";
import { daysBetween, isRealDate, isValidTimeZone } from "../../shared/domain/timezone.js";
import { BID_MODES, BID_STATES } from "./bids.state.js";

const isoDate = z.string().refine(isRealDate, "must be a date written YYYY-MM-DD");
const timeZone = z.string().max(64).refine(isValidTimeZone, "must be an IANA time zone, for example Asia/Karachi");

/** The longest range a history or stats request may cover. */
export const MAX_RANGE_DAYS = 92;

/** `from` and `to` are calendar dates in `tz` (inclusive). Both or neither. */
const dateRange = z.object({ from: isoDate.optional(), to: isoDate.optional(), tz: timeZone.default("UTC") });
const rangeRules = (v: { from?: string | undefined; to?: string | undefined }, ctx: z.RefinementCtx): void => {
  if ((v.from === undefined) !== (v.to === undefined)) ctx.addIssue({ code: "custom", path: [v.from === undefined ? "from" : "to"], message: "from and to go together" });
  else if (v.from !== undefined && v.to !== undefined) {
    if (v.from > v.to) ctx.addIssue({ code: "custom", path: ["to"], message: "must be on or after from" });
    else if (daysBetween(v.from, v.to) + 1 > MAX_RANGE_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: `a range may cover at most ${MAX_RANGE_DAYS} days` });
  }
};

/** What the history, its summary and the spreadsheet can be narrowed to, beyond the dates. All optional. */
const narrowing = {
  /** One state of a bid. The history shows every state when it is left out. */
  status: z.enum(BID_STATES).optional(),
  /** Who made the bid: `auto` (autobid), `manual` (a person through BidPilot), `external` (a person on freelancer.com). */
  mode: z.enum(BID_MODES).optional(),
  /** A word of the project title, or a Freelancer project number. */
  q: z.string().trim().min(1).max(100).optional(),
};

export const historyQuery = dateRange
  .extend({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(200).optional(),
    ...narrowing,
  })
  .superRefine(rangeRules);

/** The numbers above the history. They follow the dates, `mode` and `q`; the state is what they count, so there is no `status` here. */
export const summaryQuery = dateRange.extend({ mode: narrowing.mode, q: narrowing.q }).superRefine(rangeRules);

/** Without a range, the last 7 days up to today in `tz`. */
export const statsQuery = dateRange.superRefine(rangeRules);
/** The longest range a spreadsheet may cover. */
export const EXPORT_MAX_DAYS = 31;

/**
 * A spreadsheet needs a whole range (there is no "everything"), and a shorter one than the history allows. Without `status` it holds
 * the bids that were sent; `status=all` adds failed and pending ones, any other value holds just that state.
 */
export const exportQuery = z
  .object({ from: isoDate, to: isoDate, tz: timeZone.default("UTC"), status: z.enum(["all", ...BID_STATES]).optional(), mode: narrowing.mode, q: narrowing.q })
  .superRefine((v, ctx) => {
    if (v.from > v.to) ctx.addIssue({ code: "custom", path: ["to"], message: "must be on or after from" });
    else if (daysBetween(v.from, v.to) + 1 > EXPORT_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: `a spreadsheet may cover at most ${EXPORT_MAX_DAYS} days` });
  });

export const bidIdParam = z.object({ id: z.coerce.number().int().positive() });

export const projectParams = z.object({ projectId: z.coerce.number().int().positive() });

/** Generate Random Bid (no body), or generate for one skill (a skill link, or per-skill generation in Customize). */
/** `mode`: "auto" (the account's rules decide between AI and templates, the default), "ai" or "basic". */
const mode = z.enum(["auto", "ai", "basic"]);
export const previewBody = z.object({ skillId: z.number().int().positive().optional(), mode: mode.optional() }).optional().default({});

const signerText = (min: number, max: number) => z.string().trim().min(min).max(max);

/**
 * Signs the project's NDA in the account's name before bidding. `accept` must be the literal true: the person's statement
 * that they read the NDA and agree to sign it.
 */
const ndaSignature = z
  .object({
    accept: z.literal(true),
    fullName: signerText(2, 100),
    address: signerText(3, 200),
    city: signerText(2, 100),
    state: signerText(1, 100),
    phone: z.string().trim().regex(/^\+?[0-9][0-9 ()./-]{4,28}[0-9]$/, "must be a phone number"),
    country: signerText(2, 60),
  })
  .strict();

/**
 * Place Bid sends `{}`; a skill link sends `skillId`; Customize sends the text and/or price it edited. Anything left out
 * is generated from the account's templates and pricing rules. Prices are in the project's own currency.
 */
export const placeBidBody = z
  .object({
    skillId: z.number().int().positive().optional(),
    amount: z.number().positive().max(10_000_000).optional(),
    periodDays: z.number().int().min(1).max(365).optional(),
    text: z.string().trim().min(1).max(5000).optional(),
    mode: mode.optional(),
    nda: ndaSignature.optional(),
  })
  .optional()
  .default({});

/**
 * `sealedBids`: the person says they have unlimited (free) sealed bids, so every bid is sent sealed. `aiOnly`: bid with AI
 * proposals only, never a template. Send either or both; what is left out keeps its value.
 */
export const bidSettingsBody = z
  .object({ sealedBids: z.boolean().optional(), aiOnly: z.boolean().optional() })
  .strict()
  .refine((b) => b.sealedBids !== undefined || b.aiOnly !== undefined, { message: "send sealedBids, aiOnly or both" });

/** Lets a repeated request (a double click, a retry after a timeout) return the first result instead of bidding twice. */
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/, "must be 8 to 128 characters: letters, digits, _ . : -");
