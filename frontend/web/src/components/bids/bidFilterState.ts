import type { BidMode } from "@/api/types";
import { addDays, dateIn, MAX_HISTORY_DAYS, rangeDays } from "./bidMeta";
import type { StatusChoice } from "./bidSummaryTypes";

export type Preset = "today" | "7d" | "30d" | "custom";
export type ModeChoice = BidMode | "all";

export interface BidFilterValue {
  preset: Preset;
  from: string;
  to: string;
  status: StatusChoice;
  mode: ModeChoice;
  q: string;
}

/** The dates a preset stands for, counted in the viewer's own zone, so "today" is the viewer's today. */
export function rangeFor(preset: Exclude<Preset, "custom">, zone: string, now: Date = new Date()): { from: string; to: string } {
  const to = dateIn(zone, now);
  return { from: preset === "today" ? to : addDays(to, preset === "7d" ? -6 : -29), to };
}

export const initialFilters = (zone: string): BidFilterValue => ({ preset: "7d", ...rangeFor("7d", zone), status: "all", mode: "all", q: "" });

/** The reason a range cannot be asked for, or null. The server refuses the same ranges. */
export function rangeProblem(from: string, to: string): string | null {
  if (!from || !to) return "Choose both dates.";
  const days = rangeDays(from, to);
  if (Number.isNaN(days)) return "The end date must be on or after the start date.";
  if (days > MAX_HISTORY_DAYS) return `Choose at most ${MAX_HISTORY_DAYS} days.`;
  return null;
}
