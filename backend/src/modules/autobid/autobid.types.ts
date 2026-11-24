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
