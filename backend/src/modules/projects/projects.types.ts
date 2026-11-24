/** A stored project as the rest of BidPilot sees it. Money and rates are plain numbers (see shared/domain/money.ts). */
export interface ProjectFacts {
  /** BidPilot's own id. */
  id: number;
  freelancerProjectId: number;
  postedAt: Date;
  firstSeenAt: Date;
  title: string;
  description: string;
  type: string;
  status: string | null;
  currencyCode: string;
  /** USD per one unit of the project's currency; null when Freelancer did not send one. */
  exchangeRate: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  skills: { id: number; name: string }[];
  bidCount: number;
  bidAvg: number | null;
  isLocal: boolean;
  isHireMe: boolean;
  sellerKycRequired: boolean;
  upgrades: Record<string, boolean>;
  stale: boolean;
  detectionLagSeconds: number | null;
}

/** What is known about the client after the details call. */
export interface ClientFacts {
  countryCode: string | null;
  countryName: string | null;
  paymentVerified: boolean;
  emailVerified: boolean;
  depositMade: boolean;
  identityVerified: boolean;
  /** Null means unrated. */
  rating: { entireHistory: number | null; last12months: number | null; last3months: number | null };
  /** Authoritative upgrade flags. */
  upgrades: Record<string, boolean>;
}

/** A project as a new row, before it has an id. */
export type NewProject = Omit<ProjectFacts, "id" | "firstSeenAt">;

export type FeedDecision = "pending" | "would_bid" | "skip";

export interface FeedItem {
  project: ProjectFacts;
  client: ClientFacts | null;
  evaluation: {
    decision: FeedDecision;
    stage: number;
    reasons: { code: string; message: string }[];
    bidState: "none" | "scheduled" | "done" | "failed";
  };
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
}
