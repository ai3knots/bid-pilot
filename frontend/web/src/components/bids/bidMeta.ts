import type { BidPriceSource, BidRow, BidState } from "@/api/types";

/** How each state of a bid reads and looks. One place, so the table, the summary and the drawer never disagree. */
export const STATE_META: Record<BidState, { label: string; palette: string; explain: string }> = {
  placed: { label: "Placed", palette: "green", explain: "Freelancer accepted this bid and it still stands." },
  simulated: { label: "Simulated", palette: "cyan", explain: "Recorded but not sent: live bidding is off, so nothing reached Freelancer." },
  failed: { label: "Failed", palette: "red", explain: "The bid did not go out." },
  pending: { label: "Sending", palette: "yellow", explain: "BidPilot is sending this bid, or stopped while doing so." },
  withdrawn: { label: "Withdrawn", palette: "gray", explain: "The bid was retracted. It is still on Freelancer but no longer counts as an offer." },
  vanished: { label: "Vanished", palette: "orange", explain: "Freelancer no longer lists this bid. It deletes the bids on a project when it deletes the project." },
};

export const STATE_ORDER: BidState[] = ["placed", "simulated", "failed", "pending", "withdrawn", "vanished"];

export const PRICE_SOURCE_META: Record<BidPriceSource, { label: string; explain: string }> = {
  skill_rule: { label: "Skill price", explain: "A fixed price you set for the skill this proposal is about." },
  skill_set_rule: { label: "Skill set price", explain: "A fixed price you set for a skill set that holds the skill this proposal is about." },
  category_rule: { label: "Category price", explain: "A fixed price you set for the Freelancer category of that skill." },
  currency_rule: { label: "Fixed price", explain: "An account-wide fixed price for this budget range, in the project's own currency." },
  fixed_rule: { label: "Fixed price (USD)", explain: "An account-wide fixed price for this budget range, matched by converting the budget to USD." },
  formula: { label: "Formula", explain: "The lower and higher percentages of the project's budget set in Bid Price." },
  manual: { label: "Typed by hand", explain: "The person who made the bid chose the amount." },
};

const FALLBACK_REASONS: Record<string, string> = {
  NOT_CONFIGURED: "No AI provider is configured.",
  NO_AI_TEMPLATE: "No AI template is written for this skill.",
  FILTERS: "The project did not pass the AI bid filters.",
  LLM_BUDGET: "The hourly limit of AI calls was reached.",
  LLM_ERROR: "The AI provider returned an error.",
  AI_TEMPLATE_UNRESOLVED: "The AI template has placeholders that could not be filled.",
  AI_QUALITY: "The AI proposal failed the quality check.",
  AI_UNAVAILABLE: "AI proposals were not available for this project.",
};

/** Why an AI proposal became a template one, in words; unknown codes are shown as they are. */
export const fallbackReason = (code: string): string => FALLBACK_REASONS[code] ?? `AI could not write it (${code}).`;

export type ModeKey = "auto" | "manual" | "external";

/** Who made the bid: autobid, a person through BidPilot, or a person on freelancer.com. */
export function modeOf(source: string): { key: ModeKey; label: string } {
  if (source === "autobid") return { key: "auto", label: "Autobid" };
  if (source === "external") return { key: "external", label: "Placed on Freelancer" };
  return { key: "manual", label: source === "custom_ui" ? "Manual, edited" : "Manual" };
}

export function proposalKind(b: Pick<BidRow, "source" | "kind" | "aiFallback">): { label: string; palette: string } {
  if (b.source === "external") return { label: "Written on Freelancer", palette: "gray" };
  if (b.kind === "ai") return { label: "AI proposal", palette: "purple" };
  return { label: b.aiFallback ? "Template (AI fell back)" : "Template", palette: b.aiFallback ? "orange" : "gray" };
}

/** "24 Nov, 8:20 pm" in the viewer's own zone. */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** The exact moment, to the second, with the zone it is shown in. */
export function formatExact(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
}

export function formatDiff(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return m > 0 ? `${h} h ${m} min` : `${h} h`;
  }
  const days = Math.floor(seconds / 86400);
  const h = Math.round((seconds % 86400) / 3600);
  return h > 0 ? `${days} d ${h} h` : `${days} d`;
}

export function money(n: number | null | undefined, currency?: string): string {
  if (n == null || Number.isNaN(n)) return "—";
  const formatted = n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${formatted} ${currency}` : formatted;
}

export function budgetRange(b: Pick<BidRow, "budget" | "currency">): string {
  const { min, max } = b.budget;
  if (min == null && max == null) return "—";
  if (min != null && max != null) return `${money(min)} – ${money(max)} ${b.currency}`;
  if (min != null) return `${money(min)}+ ${b.currency}`;
  return `up to ${money(max)} ${b.currency}`;
}

export const isHourly = (b: Pick<BidRow, "periodUnit" | "projectType">): boolean => b.periodUnit === "hr_week" || (b.projectType ?? "").toLowerCase() === "hourly";

export const periodText = (b: Pick<BidRow, "periodUnit" | "projectType" | "periodDays">): string => (isHourly(b) ? `${b.periodDays} hr/week` : `${b.periodDays} ${b.periodDays === 1 ? "day" : "days"}`);

export function projectHref(b: Pick<BidRow, "link" | "seoUrl" | "freelancerProjectId">): string {
  return b.link ?? (b.seoUrl ? `https://www.freelancer.com/projects/${b.seoUrl}` : `https://www.freelancer.com/projects/${b.freelancerProjectId}`);
}

/** The time of the bid for display and sorting: when it was placed, else when it was reserved. */
export const bidTime = (b: Pick<BidRow, "placedAt" | "createdAt">): string => b.placedAt ?? b.createdAt;

// ---- dates, in the viewer's own zone ------------------------------------------------------------------------------

export const browserZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** The calendar date (YYYY-MM-DD) of a moment in a zone. */
export function dateIn(zone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Days in an inclusive range, or NaN when either date is missing or the range is backwards. */
export function rangeDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) || a > b ? Number.NaN : Math.round((b - a) / 86_400_000) + 1;
}

/** What the server allows: a history covers up to 92 days and a spreadsheet up to 31. */
export const MAX_HISTORY_DAYS = 92;
export const MAX_EXPORT_DAYS = 31;
