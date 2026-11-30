import type { XlsxCell } from "../../infra/files/xlsx.js";
import { describeErrorCode } from "../../infra/freelancer/classify.js";
import { numericToNumber } from "../../shared/domain/money.js";
import { stateOf, type BidState } from "./bids.state.js";
import type { BidRecord } from "./bids.types.js";

/** The first 16 columns are the spreadsheet as it was first built; newer ones are only ever added at the end. */
export const EXPORT_HEADERS = [
  "Bid time",
  "Project time",
  "Delay (s)",
  "Project",
  "Type",
  "Amount",
  "Currency",
  "Period (days)",
  "Average bid",
  "Bids at the time",
  "Budget from",
  "Budget to",
  "Made by",
  "Kind",
  "Status",
  "Sealed",
  "Result",
  "Reason",
  "Profile",
  "Skill",
  "Price set by",
  "Proposal",
  "AI model",
  "Freelancer project",
  "Freelancer bid",
] as const;
export const EXPORT_WIDTHS = [18, 18, 10, 48, 9, 12, 9, 13, 12, 15, 12, 12, 14, 8, 11, 8, 12, 48, 24, 20, 20, 22, 20, 14, 14];

/** "2026-11-24 20:20": the moment as the wall clock read in the person's own time zone. */
export function localStamp(at: Date, tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

const MADE_BY: Record<BidRecord["source"], string> = { autobid: "BidPilot (auto)", quick: "BidPilot", custom_ui: "BidPilot (edited)", external: "Custom bid" };

const RESULT: Record<BidState, string> = { placed: "Placed", simulated: "Simulated", failed: "Failed", pending: "Pending", withdrawn: "Withdrawn", vanished: "Vanished" };

/** What decided the amount, in words a person recognises; empty for bids made before it was kept. */
export const PRICE_SOURCE_LABEL: Readonly<Record<NonNullable<BidRecord["priceSource"]>, string>> = {
  skill_rule: "Skill price",
  skill_set_rule: "Skill set price",
  category_rule: "Category price",
  currency_rule: "Fixed price (own currency)",
  fixed_rule: "Fixed price (USD)",
  formula: "Formula",
  manual: "Typed by hand",
};

/** How the proposal was written. A bid placed directly on Freelancer was written by the person, not by BidPilot. */
const proposalOf = (b: BidRecord): string => {
  if (b.source === "external") return "Written on Freelancer";
  if (b.kind === "ai") return "AI";
  return b.aiFallback ? "Template (AI fell back)" : "Template";
};

/** One spreadsheet row per bid, in the order given. */
export function exportRows(rows: readonly BidRecord[], tz: string): XlsxCell[][] {
  return rows.map((b) => {
    const at = b.placedAt ?? b.createdAt;
    const state = stateOf(b);
    return [
      localStamp(at, tz),
      localStamp(b.projectPostedAt, tz),
      Math.max(0, Math.round((at.getTime() - b.projectPostedAt.getTime()) / 1000)),
      b.projectTitle,
      b.projectType ?? "",
      numericToNumber(b.amount),
      b.currencyCode,
      b.periodDays,
      numericToNumber(b.avgBidAtBid),
      b.bidCountAtBid,
      numericToNumber(b.budgetMin),
      numericToNumber(b.budgetMax),
      MADE_BY[b.source],
      b.kind === "ai" ? "AI" : "Basic",
      RESULT[b.status],
      b.sealed ? "Yes" : "No",
      RESULT[state],
      (b.status === "failed" ? describeErrorCode(b.errorCode) : null) ?? "",
      b.profileName ?? "",
      b.skillName ?? "",
      b.priceSource ? PRICE_SOURCE_LABEL[b.priceSource] : "",
      proposalOf(b),
      b.aiModel ?? "",
      b.freelancerProjectId,
      b.freelancerBidId,
    ];
  });
}
