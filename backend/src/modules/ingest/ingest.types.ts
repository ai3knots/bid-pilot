export interface IngestSettings {
  pollIntervalSeconds: number;
  searchLimit: number;
  detailsBatch: number;
  maxProjectAgeSeconds: number;
  retentionDays: number;
  skillsPerQuery: number;
  /** Pages read per search while pages come back full. Defaults to 1 when absent (tests). */
  searchMaxPages?: number | undefined;
  /** Ask only for projects updated within the maximum project age (`from_time`). Off when absent (tests). */
  recentOnly?: boolean | undefined;
  /** Project types to search; both (or none given) means no restriction. */
  projectTypes?: readonly ("fixed" | "hourly")[] | undefined;
}

/** A project that passed both stages for an account. The orchestrator and the notification stream listen for these. */
export interface WouldBidEvent {
  evaluationId: number;
  accountId: number;
  projectId: number;
  freelancerProjectId: number;
  title: string;
  postedAt: Date;
}

export interface DecisionListener {
  onWouldBid(events: readonly WouldBidEvent[]): Promise<void>;
  /** Live Freelancer facts changed for stored projects (bid count, status, client, …). Optional for listeners that only schedule bids. */
  onProjectsUpdated?(projectIds: readonly number[]): Promise<void>;
}

export const noopListener: DecisionListener = {
  onWouldBid: () => Promise.resolve(),
  onProjectsUpdated: () => Promise.resolve(),
};

export interface PollSummary {
  outcome: "ok" | "idle";
  accountId: number | null;
  /** Whose token made the calls; null for an idle poll, which makes none. */
  tokenSource: "system" | "account" | null;
  returned: number;
  newProjects: number;
  staleProjects: number;
  malformed: number;
  evaluations: number;
  wouldBid: number;
  pending: number;
  rateRemaining: number | null;
  durationMs: number;
  /** True when a search ran out of pages while they were still full: some matching projects may not have been read. */
  searchTruncated?: boolean | undefined;
}
