import type { autobidSettings } from "./autobid.schema.js";

export type AutobidRecord = typeof autobidSettings.$inferSelect;

export interface AutobidView {
  enabled: boolean;
  delaySeconds: number;
  intervalSeconds: number;
  timeLimitMinutes: number | null;
  timeLimitUntil: string | null;
  bidsLimit: number | null;
  bidsPlaced: number;
  stoppedReason: string | null;
  summary: string;
  remainingMinutes: number | null;
  remainingBids: number | null;
}

/** Fields omitted from an update keep their current value ("Keep current limit", PRD FR-076). `null` means no limit. */
export interface AutobidUpdate {
  enabled?: boolean | undefined;
  delaySeconds?: number | undefined;
  intervalSeconds?: number | undefined;
  timeLimitMinutes?: number | null | undefined;
  bidsLimit?: number | null | undefined;
}

/** What a person sets for a schedule. */
export interface ScheduleInput {
  days: number[];
  startTime: string;
  timezone: string;
  stopAfterHours: number | null;
  stopAfterBids: number | null;
  enabled: boolean;
}

export interface ScheduleView extends ScheduleInput {
  id: number;
  /** The local date it last started (YYYY-MM-DD), or null if it never has. */
  lastFiredOn: string | null;
  /** The schedule in words, for the list. */
  description: string;
}

/** What one pass over the schedules did. */
export interface ScheduleRunSummary {
  started: number;
  /** Due, but autobidding was already running, so it was left alone. */
  skipped: number;
  /** Due, but the account cannot bid right now; not claimed, so a later pass inside the window may still start it. */
  waiting: number;
  /** Due, but another worker started it first. */
  startedElsewhere: number;
}
