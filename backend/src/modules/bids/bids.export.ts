import type { XlsxCell } from "../../infra/files/xlsx.js";
import { numericToNumber } from "../../shared/domain/money.js";
import type { BidRecord } from "./bids.types.js";

export const EXPORT_HEADERS = ["Bid time", "Project time", "Delay (s)", "Project", "Type", "Amount", "Currency", "Period (days)", "Average bid", "Bids at the time", "Budget from", "Budget to", "Made by", "Kind", "Status", "Sealed"] as const;
export const EXPORT_WIDTHS = [18, 18, 10, 48, 9, 12, 9, 13, 12, 15, 12, 12, 14, 8, 11, 8];

/** "2026-11-24 20:20": the moment as the wall clock read in the person's own time zone. */
export function localStamp(at: Date, tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

const MADE_BY: Record<BidRecord["source"], string> = { autobid: "BidPilot (auto)", quick: "BidPilot", custom_ui: "BidPilot (edited)", external: "Custom bid" };

/** One spreadsheet row per bid, in the order given. */
export function exportRows(rows: readonly BidRecord[], tz: string): XlsxCell[][] {
  return rows.map((b) => {
    const at = b.placedAt ?? b.createdAt;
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
      b.status === "simulated" ? "Simulated" : "Placed",
      b.sealed ? "Yes" : "No",
    ];
  });
}
