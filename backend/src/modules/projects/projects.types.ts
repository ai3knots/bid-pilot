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
  /** Path after /projects/ on freelancer.com; null for rows stored before it was captured. */
  seoUrl: string | null;
  /** Lower-case language code; null for older rows. */
  language: string | null;
  upgrades: Record<string, boolean>;
  stale: boolean;
  detectionLagSeconds: number | null;
}

/** What is known about the client after the details call. */
export interface ClientFacts {
  countryCode: string | null;
  countryName: string | null;
  city: string | null;
  /** Freelancer username when the details call includes it; used for blacklist matching. */
  username: string | null;
  paymentVerified: boolean;
  emailVerified: boolean;
  depositMade: boolean;
  identityVerified: boolean;
  /** Null means unrated. */
  rating: { entireHistory: number | null; last12months: number | null; last3months: number | null };
  /** Null when Freelancer did not send a count for that window. */
  reviewCount: { entireHistory: number | null; last12months: number | null; last3months: number | null };
  /** Authoritative upgrade flags. */
  upgrades: Record<string, boolean>;
}

/** A project as a new row, before it has an id. */
export type NewProject = Omit<ProjectFacts, "id" | "firstSeenAt">;

export type FeedDecision = "pending" | "would_bid" | "skip";

/** What the account already did about a project: the bid it has on it, if any. A failed bid is shown too, so it can be retried. */
export interface MyBid {
  bidId: number;
  status: "pending" | "placed" | "simulated" | "failed";
  source: "autobid" | "quick" | "custom_ui" | "external";
}

/** A price BidPilot would suggest for a project, worked out from the account's rules alone. Not a quote: see FeedEnricher. */
export interface SuggestedBid {
  amount: number;
  currency: string;
  periodDays: number;
}

export interface FeedItem {
  project: ProjectFacts;
  client: ClientFacts | null;
  evaluation: {
    decision: FeedDecision;
    stage: number;
    reasons: { code: string; message: string }[];
    bidState: "none" | "scheduled" | "done" | "failed";
  };
  myBid: MyBid | null;
  /** Filled in by the FeedEnricher; null when the project has no usable budget. */
  suggested: SuggestedBid | null;
  /** Would the account's "ai" filters give this project an AI bid? Null while the client's details are missing. */
  aiEligible: boolean | null;
}

/**
 * Adds to each feed item what needs other modules (pricing, matching). Implemented in the bids module and bound by the
 * container, the same way accounts gets its skills sink, so the projects module never imports them. It must not call
 * Freelancer: a feed read would otherwise spend the 400-per-hour bid budget.
 */
export interface FeedEnricher {
  enrich(accountId: number, items: readonly Pick<FeedItem, "project" | "client">[]): Promise<{ suggested: SuggestedBid | null; aiEligible: boolean | null }[]>;
}

/**
 * The listing types a project can carry and the upgrade key each is stored under. "recruiter" only appears in the
 * client details (the upgrade_details projection), which is why the client's flags are read before the project's.
 */
export const LISTING_KEYS = { featured: "featured", sealed: "sealed", nda: "NDA", urgent: "urgent", recruiter: "recruiter", ip: "ip_contract" } as const;
export type ListingType = keyof typeof LISTING_KEYS;
export const LISTING_TYPES = Object.keys(LISTING_KEYS) as ListingType[];

/** A project the account asked about by its link: the same as a feed entry, except the account may never have had it evaluated. */
export type LookupItem = Omit<FeedItem, "evaluation"> & { evaluation: FeedItem["evaluation"] | null };

/** One line of the Project Report checklist (Bidman parity). */
export interface ReportCheck {
  ok: boolean;
  text: string;
}

export interface ProjectReport {
  sections: {
    project: ReportCheck[];
    client: ReportCheck[];
    templates: ReportCheck[];
  };
  footer: string;
}

/** Fills the Project Report checklist using matching + templates without the projects module importing them. */
export interface LookupReporter {
  build(accountId: number, item: LookupItem): Promise<ProjectReport>;
}

export interface LookupResult {
  found: boolean;
  /** What to tell the person when there is no decision to show. */
  hint: string | null;
  item: LookupItem | null;
  report: ProjectReport | null;
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
}
