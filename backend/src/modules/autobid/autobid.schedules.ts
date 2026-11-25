// When a schedule should start autobidding. Pure: a schedule and an instant in, a yes or no out. Times are written in the
// schedule's own time zone ("07:00 in New York on Fridays"), so what "now" means is worked out per schedule.
import { dateIn } from "../../shared/domain/timezone.js";

/** A schedule starts autobidding only if it is noticed within this long after its start time; later, the day is skipped. */
export const CATCH_UP_MINUTES = 30;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export interface ScheduleTiming {
  /** 0 is Sunday, 6 is Saturday. */
  days: readonly number[];
  /** "HH:MM", 24-hour, in `timezone`. */
  startTime: string;
  timezone: string;
  /** The local date it last started, so it starts once a day. */
  lastFiredOn: string | null;
}

export interface LocalMoment {
  /** YYYY-MM-DD in the zone. */
  date: string;
  /** 0 is Sunday. */
  weekday: number;
  /** Minutes since local midnight. */
  minutes: number;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** What the clock on the wall says in `timezone` at the instant `at`. */
export function localMoment(timezone: string, at: Date): LocalMoment {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return { date: dateIn(timezone, at), weekday: WEEKDAY_INDEX[get("weekday")] ?? 0, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** "07:30" becomes 450. */
export function minutesOf(startTime: string): number {
  const [h, m] = startTime.split(":");
  return Number(h) * 60 + Number(m);
}

export type DueDecision = { due: true; localDate: string } | { due: false; reason: "wrong_day" | "not_yet" | "missed" | "already_started" };

/**
 * Should this schedule start autobidding now? Yes on one of its days, once its start time has come, as long as it is
 * still within the catch-up window and it has not already started today. A start time that passed longer ago than the
 * window (the workers were down) is skipped rather than started late. The window never runs past midnight: a 23:50
 * schedule noticed at 00:05 is missed.
 */
export function isDue(s: ScheduleTiming, now: Date): DueDecision {
  const local = localMoment(s.timezone, now);
  if (!s.days.includes(local.weekday)) return { due: false, reason: "wrong_day" };
  const sinceStart = local.minutes - minutesOf(s.startTime);
  if (sinceStart < 0) return { due: false, reason: "not_yet" };
  if (sinceStart > CATCH_UP_MINUTES) return { due: false, reason: "missed" };
  if (s.lastFiredOn === local.date) return { due: false, reason: "already_started" };
  return { due: true, localDate: local.date };
}

/** "Mon, Wed and Fri at 07:00 (Asia/Karachi)": a schedule in words. */
export function describeSchedule(s: Pick<ScheduleTiming, "days" | "startTime" | "timezone">): string {
  const names = [...new Set(s.days)].sort((a, b) => a - b).map((d) => (WEEKDAYS[d] ?? "").slice(0, 3));
  const list = names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${list} at ${s.startTime} (${s.timezone})`;
}
