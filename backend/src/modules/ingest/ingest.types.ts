export interface IngestSettings {
  pollIntervalSeconds: number;
  searchLimit: number;
  detailsBatch: number;
  maxProjectAgeSeconds: number;
  retentionDays: number;
  skillsPerQuery: number;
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
}
