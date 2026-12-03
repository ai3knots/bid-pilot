// Anti-corruption layer for Freelancer's project endpoints. The raw JSON (shapes verified against the live API on
// 2026-11-23/24, see Docs/BidPilot – API Findings.md) is validated here once; everything else in BidPilot works with
// the plain types below and never sees raw API fields. Fields BidPilot does not use are dropped on purpose: client
// names, ratings per category and the like are never read (PRD NFR-08, data minimisation). The client's city is the one
// location detail kept, because the project card shows it beside the country flag.
import { z } from "zod";
import { FlnError, type FreelancerReader } from "./reader.js";

// ---- domain types returned to callers ----------------------------------------------------------------------------

export interface FlnProject {
  freelancerProjectId: number;
  title: string;
  description: string;
  type: string; // "fixed" or "hourly"; other values are possible and rejected by the matching rules
  status: string | null;
  postedAt: Date;
  currency: { code: string; exchangeRate: number | null };
  budget: { min: number | null; max: number | null };
  skills: { id: number; name: string }[];
  bidCount: number;
  bidAvg: number | null;
  isLocal: boolean;
  isHireMe: boolean;
  sellerKycRequired: boolean;
  /** The path after /projects/ on freelancer.com; with it a project link can be built and a pasted link looked up. */
  seoUrl: string | null;
  /** Lower-case language code as Freelancer reports it, for example "en". */
  language: string | null;
  /** Search results report `pf_only` as false even when it is true; only the details call is authoritative. */
  upgrades: Record<string, boolean>;
}

export interface FlnClientInfo {
  country: { code: string; name: string } | null;
  city: string | null;
  /** Present when Freelancer includes it on owner_info; used for blacklist matching. */
  username: string | null;
  paymentVerified: boolean;
  emailVerified: boolean;
  depositMade: boolean;
  identityVerified: boolean;
  /** Overall rating per window; null when the client has no reviews (the API returns 0 for unrated clients). */
  rating: { entireHistory: number | null; last12months: number | null; last3months: number | null };
  /** Review counts per window from employer reputation when present, else freelancer reputation. */
  reviewCount: { entireHistory: number | null; last12months: number | null; last3months: number | null };
}

export interface FlnProjectDetails {
  freelancerProjectId: number;
  client: FlnClientInfo | null;
  /** Authoritative upgrade flags (requires the `upgrade_details` projection). */
  upgrades: Record<string, boolean>;
}

export interface FlnBidInfo {
  /** Allowed bid range, in the project's own currency. */
  minimum: number;
  maximum: number;
  /** Freelancer's suggested bid, if it returned one. */
  defaultAmount: number | null;
  defaultPeriodDays: number | null;
}

// ---- raw shapes --------------------------------------------------------------------------------------------------

const num = z.number().finite();
const upgradesSchema = z.record(z.string(), z.unknown()).transform((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === true])));

// Freelancer documents several of these as nullable (`jobs`, `description`, ...). Every optional field accepts `null` as well as
// "absent", so a project is never dropped as malformed just because a field is null; the `compact` query flag is no longer what
// keeps the parser working.
const rawProject = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().nullish(),
  status: z.string().nullish(),
  type: z.string(),
  currency: z.object({ code: z.string(), exchange_rate: num.nullish() }),
  budget: z.object({ minimum: num.nullish(), maximum: num.nullish() }).nullish(),
  jobs: z.array(z.object({ id: z.number().int(), name: z.string() })).nullish(),
  time_submitted: num.nullish(),
  submitdate: num.nullish(),
  bid_stats: z.object({ bid_count: num.nullish(), bid_avg: num.nullish() }).nullish(),
  local: z.boolean().nullish(),
  hireme: z.boolean().nullish(),
  is_seller_kyc_required: z.boolean().nullish(),
  seo_url: z.string().nullish(),
  language: z.string().nullish(),
  upgrades: upgradesSchema.nullish(),
  /** Documented on the project object; a deleted project is not worth storing or bidding on. */
  deleted: z.boolean().nullish(),
});

const rating = z
  .object({
    overall: num.nullish(),
    /** Live Freelancer reputation objects return `reviews`; test fixtures also use `review_count`. */
    reviews: z.number().int().nonnegative().nullish(),
    review_count: z.number().int().nonnegative().nullish(),
  })
  .nullish();
const reputationWindows = z.object({ entire_history: rating, last12months: rating, last3months: rating }).nullish();
const rawOwner = z.object({
  city: z.string().nullish(),
  username: z.string().nullish(),
  country: z.object({ code: z.string().nullish(), name: z.string().nullish() }).nullish(),
  reputation: reputationWindows,
  /** Prefer this when present: project owners are employers for our purpose. */
  employer_reputation: reputationWindows,
  status: z
    .object({
      payment_verified: z.boolean().nullish(),
      email_verified: z.boolean().nullish(),
      deposit_made: z.boolean().nullish(),
      identity_verified: z.boolean().nullish(),
    })
    .nullish(),
});

const rawDetails = z.object({ id: z.number().int().positive(), owner_info: rawOwner.nullish(), upgrades: upgradesSchema.nullish() });

const rawBidInfo = z.object({
  minimum_bid: num,
  maximum_bid: num,
  default_bid: z.object({ amount: num.nullable().optional(), period: num.nullable().optional() }).nullish(),
});

const envelope = z.object({ result: z.unknown() });

// ---- mapping -----------------------------------------------------------------------------------------------------

/** A client with no reviews comes back as overall 0. That means unrated, not "rated zero". */
const ratingOf = (r: { overall?: number | null | undefined } | null | undefined): number | null => (typeof r?.overall === "number" && r.overall > 0 ? Number(r.overall.toFixed(2)) : null);

const reviewCountOf = (r: { reviews?: number | null | undefined; review_count?: number | null | undefined } | null | undefined): number | null => {
  const count = r?.reviews ?? r?.review_count;
  return typeof count === "number" && Number.isFinite(count) && count >= 0 ? Math.trunc(count) : null;
};

/** "/software-development/Fix-Bug/" becomes "software-development/Fix-Bug". */
export function trimSlashes(path: string): string {
  return path.trim().replace(/^\/+/, "").replace(/\/+$/, "");
}

function toProject(raw: z.infer<typeof rawProject>): FlnProject | null {
  const submitted = raw.time_submitted ?? raw.submitdate;
  if (submitted === undefined || submitted === null) return null; // without a posting time the project cannot be aged or measured
  return {
    freelancerProjectId: raw.id,
    title: raw.title,
    description: raw.description ?? "",
    type: raw.type,
    status: raw.status ?? null,
    postedAt: new Date(submitted * 1000),
    currency: { code: raw.currency.code, exchangeRate: raw.currency.exchange_rate ?? null },
    budget: { min: raw.budget?.minimum ?? null, max: raw.budget?.maximum ?? null },
    skills: (raw.jobs ?? []).map((j) => ({ id: j.id, name: j.name })),
    bidCount: raw.bid_stats?.bid_count ?? 0,
    bidAvg: raw.bid_stats?.bid_avg ?? null,
    isLocal: raw.local ?? false,
    isHireMe: raw.hireme ?? false,
    sellerKycRequired: raw.is_seller_kyc_required ?? false,
    seoUrl: raw.seo_url ? trimSlashes(raw.seo_url) || null : null,
    language: raw.language ? raw.language.trim().toLowerCase().slice(0, 12) || null : null,
    upgrades: raw.upgrades ?? {},
  };
}

function toClient(raw: z.infer<typeof rawOwner>): FlnClientInfo {
  const s = raw.status ?? {};
  // Employer reputation is the right source for a project owner; fall back to the general reputation windows.
  const rep = raw.employer_reputation ?? raw.reputation;
  const username = raw.username?.trim().toLowerCase().slice(0, 64) || null;
  return {
    country: raw.country?.code ? { code: raw.country.code.toUpperCase(), name: raw.country.name ?? raw.country.code.toUpperCase() } : null,
    city: raw.city?.trim() ? raw.city.trim().slice(0, 100) : null,
    username,
    paymentVerified: s.payment_verified === true,
    emailVerified: s.email_verified === true,
    depositMade: s.deposit_made === true,
    identityVerified: s.identity_verified === true,
    rating: {
      entireHistory: ratingOf(rep?.entire_history),
      last12months: ratingOf(rep?.last12months),
      last3months: ratingOf(rep?.last3months),
    },
    reviewCount: {
      entireHistory: reviewCountOf(rep?.entire_history),
      last12months: reviewCountOf(rep?.last12months),
      last3months: reviewCountOf(rep?.last3months),
    },
  };
}

function listOf(body: unknown, key: string): unknown[] {
  const parsed = envelope.safeParse(body);
  const result = parsed.success ? (parsed.data.result as Record<string, unknown> | null) : null;
  const list = result?.[key];
  if (Array.isArray(list)) return list;
  // The API returns an object keyed by id in some projections.
  if (list && typeof list === "object") return Object.values(list);
  throw new FlnError(`unexpected response shape: no "${key}" list`);
}

// ---- calls -------------------------------------------------------------------------------------------------------

export interface SearchResult {
  projects: FlnProject[];
  /** Entries that failed validation and were skipped. Logged by the caller; never silently ignored. */
  malformed: number;
  rateLimitRemaining: number | null;
  /** Freelancer's own count of projects matching the query (`result.total_count`), when it sent one. */
  totalCount: number | null;
  /** How many pages were read. */
  pages: number;
  /**
   * True when every page read was full and the allowed number of pages ran out, so more matching projects may exist that were
   * not read. The caller should say so: a project missed here is never seen.
   */
  truncated: boolean;
  /** Projects Freelancer flagged `deleted`, left out. */
  deleted: number;
}

export interface SearchQuery {
  skillIds: readonly number[];
  /** Results per page. */
  limit: number;
  /** How many pages to read when pages come back full (default 1). */
  maxPages?: number | undefined;
  /** Only projects last updated at or after this moment (`from_time`). */
  updatedSince?: Date | undefined;
  /** Only projects carrying one of these upgrades (`project_upgrades[]`, for example "NDA"; verified live 2026-12-03 with no skill filter). */
  upgrades?: readonly string[] | undefined;
  /** Restrict to these project types (`project_types[]`). Leave out, or pass both, for no restriction. */
  projectTypes?: readonly ("fixed" | "hourly")[] | undefined;
}

/**
 * Newest-updated active projects that carry at least one of the given skills (server-side OR). When a page comes back full the
 * next one is read (`offset`), up to `maxPages`, so a burst of updates cannot silently push a new project out of the window.
 * Parameters per the Freelancer docs, Projects // Projects, "Search for Active Projects".
 */
export async function searchActiveProjects(reader: FreelancerReader, query: SearchQuery): Promise<SearchResult> {
  const maxPages = Math.max(1, Math.floor(query.maxPages ?? 1));
  const onlyType = query.projectTypes && query.projectTypes.length === 1 ? query.projectTypes : undefined;
  const found = new Map<number, FlnProject>();
  let malformed = 0;
  let deleted = 0;
  let rateLimitRemaining: number | null = null;
  let totalCount: number | null = null;
  let pages = 0;
  let truncated = false;

  for (let page = 0; page < maxPages; page++) {
    const res = await reader.get("/api/projects/0.1/projects/active/", {
      jobs: query.skillIds,
      limit: query.limit,
      ...(page > 0 ? { offset: page * query.limit } : {}),
      sort_field: "time_updated",
      job_details: true,
      full_description: true,
      compact: true,
      ...(query.updatedSince ? { from_time: Math.floor(query.updatedSince.getTime() / 1000) } : {}),
      ...(onlyType ? { project_types: onlyType } : {}),
      ...(query.upgrades?.length ? { project_upgrades: query.upgrades } : {}),
    });
    pages++;
    rateLimitRemaining = res.rateLimit.remaining;
    const count = (envelope.safeParse(res.body).data?.result as { total_count?: unknown } | null | undefined)?.total_count;
    if (typeof count === "number" && Number.isFinite(count)) totalCount = count;

    const items = listOf(res.body, "projects");
    for (const item of items) {
      const parsed = rawProject.safeParse(item);
      if (!parsed.success) {
        malformed++;
        continue;
      }
      if (parsed.data.deleted === true) {
        deleted++;
        continue;
      }
      const project = toProject(parsed.data);
      if (project) found.set(project.freelancerProjectId, project);
      else malformed++;
    }

    if (items.length < query.limit) break; // a short page is the last one
    if (totalCount !== null && (page + 1) * query.limit >= totalCount) break; // Freelancer says that was everything
    if (page === maxPages - 1) truncated = true;
  }
  return { projects: [...found.values()], malformed, rateLimitRemaining, totalCount, pages, truncated, deleted };
}

/** Client data and authoritative upgrade flags for a batch of projects, in one call. */
export async function fetchProjectDetails(reader: FreelancerReader, freelancerProjectIds: readonly number[]): Promise<Map<number, FlnProjectDetails>> {
  const out = new Map<number, FlnProjectDetails>();
  if (!freelancerProjectIds.length) return out;
  const res = await reader.get("/api/projects/0.1/projects/", {
    projects: freelancerProjectIds,
    owner_info: true,
    upgrade_details: true,
    compact: true,
  });
  for (const item of listOf(res.body, "projects")) {
    const parsed = rawDetails.safeParse(item);
    if (!parsed.success) continue;
    out.set(parsed.data.id, {
      freelancerProjectId: parsed.data.id,
      client: parsed.data.owner_info ? toClient(parsed.data.owner_info) : null,
      upgrades: parsed.data.upgrades ?? {},
    });
  }
  return out;
}

/** The bid range Freelancer allows for a project, and its suggested bid. One call from the "bids" budget. */
export async function fetchBidInfo(reader: FreelancerReader, freelancerProjectId: number): Promise<FlnBidInfo> {
  const res = await reader.get(`/api/projects/0.1/projects/${freelancerProjectId}/bidinfo/`);
  const envelopeParsed = envelope.safeParse(res.body);
  const parsed = rawBidInfo.safeParse(envelopeParsed.success ? envelopeParsed.data.result : null);
  if (!parsed.success) throw new FlnError("unexpected bid info response shape");
  const { minimum_bid, maximum_bid, default_bid } = parsed.data;
  return {
    minimum: minimum_bid,
    maximum: maximum_bid,
    defaultAmount: default_bid?.amount ?? null,
    defaultPeriodDays: default_bid?.period ?? null,
  };
}

// ---- the account's own bids ----------------------------------------------------------------------------------------

/** One bid the account made, whoever made it (BidPilot or a person on freelancer.com), with the project it is on. */
export interface FlnMyBid {
  bidId: number;
  freelancerProjectId: number;
  amount: number;
  periodDays: number;
  description: string;
  submittedAt: Date;
  sealed: boolean;
  /** The Freelancer profile the bid was made with (verified: the bid object carries `profile_id`), or null. */
  profileId: number | null;
  project: {
    title: string;
    type: string;
    currencyCode: string;
    budget: { min: number | null; max: number | null };
    postedAt: Date | null;
    seoUrl: string | null;
  } | null;
}

const rawMyBid = z.object({
  id: z.number().int().positive(),
  project_id: z.number().int().positive(),
  retracted: z.boolean().nullish(),
  amount: num,
  period: num.nullish(),
  description: z.string().nullish(),
  time_submitted: num.nullish(),
  submitdate: num.nullish(),
  sealed: z.boolean().nullish(),
  profile_id: z.number().int().positive().nullish(),
});

const rawBidProject = z.object({
  title: z.string(),
  type: z.string().nullish(),
  currency: z.object({ code: z.string() }).nullish(),
  budget: z.object({ minimum: num.nullish(), maximum: num.nullish() }).nullish(),
  time_submitted: num.nullish(),
  seo_url: z.string().nullish(),
});

export interface MyBidsResult {
  bids: FlnMyBid[];
  /** Entries that failed validation and were skipped. Logged by the caller. */
  malformed: number;
  /** Bids the bidder withdrew. They are not returned in `bids`, but they still exist, so they are not "vanished". */
  retractedBidIds: number[];
  /** How many bid entries the response held (before anything was skipped): equal to the limit means the list may continue. */
  entries: number;
}

/**
 * The newest bids an account has made, with their projects (`project_details`). The call is the one checked live on
 * 2026-11-24 (`bidders[]`, `project_details`, `limit`); it counts against the "list_bids" budget. A bid the bidder withdrew is
 * left out. A bid whose project the response does not describe is still returned, with `project: null`.
 */
export async function fetchMyBids(reader: FreelancerReader, query: { bidderId: number; limit: number; offset?: number | undefined }): Promise<MyBidsResult> {
  // Newest first, and `offset` is honoured (verified live 2026-11-30). A bid on a project Freelancer has since deleted is gone.
  const res = await reader.get("/api/projects/0.1/bids/", { bidders: [query.bidderId], project_details: true, limit: query.limit, ...(query.offset ? { offset: query.offset } : {}) });
  const rawBids = listOf(res.body, "bids");
  // The projects come as an object keyed by id (or, in some projections, a list that carries the id).
  const rawProjects = (envelope.safeParse(res.body).data?.result as { projects?: unknown } | null | undefined)?.projects;
  const entries: [number, unknown][] = Array.isArray(rawProjects)
    ? rawProjects.map((p) => [Number((p as { id?: unknown } | null)?.id), p])
    : rawProjects && typeof rawProjects === "object"
      ? Object.entries(rawProjects).map(([id, p]) => [Number(id), p])
      : [];
  const byId = new Map<number, z.infer<typeof rawBidProject>>();
  for (const [id, raw] of entries) {
    const parsed = rawBidProject.safeParse(raw);
    if (parsed.success && Number.isInteger(id)) byId.set(id, parsed.data);
  }

  const bids: FlnMyBid[] = [];
  const retractedBidIds: number[] = [];
  let malformed = 0;
  for (const raw of rawBids) {
    const parsed = rawMyBid.safeParse(raw);
    const when = parsed.success ? (parsed.data.time_submitted ?? parsed.data.submitdate) : undefined;
    if (!parsed.success || when === undefined || when === null) {
      malformed++;
      continue;
    }
    const b = parsed.data;
    if (b.retracted === true) {
      retractedBidIds.push(b.id);
      continue;
    }
    const p = byId.get(b.project_id);
    bids.push({
      bidId: b.id,
      freelancerProjectId: b.project_id,
      amount: b.amount,
      periodDays: Math.max(1, Math.round(b.period ?? 1)),
      description: b.description ?? "",
      submittedAt: new Date(when * 1000),
      sealed: b.sealed === true,
      profileId: b.profile_id ?? null,
      project: p
        ? {
            title: p.title,
            type: p.type ?? "fixed",
            currencyCode: p.currency?.code ?? "USD",
            budget: { min: p.budget?.minimum ?? null, max: p.budget?.maximum ?? null },
            postedAt: p.time_submitted === undefined || p.time_submitted === null ? null : new Date(p.time_submitted * 1000),
            seoUrl: p.seo_url ? trimSlashes(p.seo_url) || null : null,
          }
        : null,
    });
  }
  return { bids, malformed, retractedBidIds, entries: rawBids.length };
}
