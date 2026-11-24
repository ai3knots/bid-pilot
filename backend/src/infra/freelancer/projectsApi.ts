// Anti-corruption layer for Freelancer's project endpoints. The raw JSON (shapes verified against the live API on
// 2026-11-23/24, see Docs/BidPilot – API Findings.md) is validated here once; everything else in BidPilot works with
// the plain types below and never sees raw API fields. Fields BidPilot does not use are dropped on purpose: client
// names, cities, ratings per category and the like are never read (PRD NFR-08, data minimisation).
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
  /** Search results report `pf_only` as false even when it is true; only the details call is authoritative. */
  upgrades: Record<string, boolean>;
}

export interface FlnClientInfo {
  country: { code: string; name: string } | null;
  paymentVerified: boolean;
  emailVerified: boolean;
  depositMade: boolean;
  identityVerified: boolean;
  /** Overall rating per window; null when the client has no reviews (the API returns 0 for unrated clients). */
  rating: { entireHistory: number | null; last12months: number | null; last3months: number | null };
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

const rawProject = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().optional(),
  status: z.string().optional(),
  type: z.string(),
  currency: z.object({ code: z.string(), exchange_rate: num.nullable().optional() }),
  budget: z.object({ minimum: num.nullable().optional(), maximum: num.nullable().optional() }).optional(),
  jobs: z.array(z.object({ id: z.number().int(), name: z.string() })).optional(),
  time_submitted: num.optional(),
  submitdate: num.optional(),
  bid_stats: z.object({ bid_count: num.optional(), bid_avg: num.nullable().optional() }).optional(),
  local: z.boolean().optional(),
  hireme: z.boolean().optional(),
  is_seller_kyc_required: z.boolean().optional(),
  upgrades: upgradesSchema.optional(),
});

const rating = z.object({ overall: num.nullable().optional() }).optional();
const rawOwner = z.object({
  country: z.object({ code: z.string().optional(), name: z.string().optional() }).optional(),
  reputation: z.object({ entire_history: rating, last12months: rating, last3months: rating }).optional(),
  status: z
    .object({
      payment_verified: z.boolean().optional(),
      email_verified: z.boolean().optional(),
      deposit_made: z.boolean().optional(),
      identity_verified: z.boolean().optional(),
    })
    .optional(),
});

const rawDetails = z.object({ id: z.number().int().positive(), owner_info: rawOwner.nullish(), upgrades: upgradesSchema.optional() });

const rawBidInfo = z.object({
  minimum_bid: num,
  maximum_bid: num,
  default_bid: z.object({ amount: num.nullable().optional(), period: num.nullable().optional() }).nullish(),
});

const envelope = z.object({ result: z.unknown() });

// ---- mapping -----------------------------------------------------------------------------------------------------

/** A client with no reviews comes back as overall 0. That means unrated, not "rated zero". */
const ratingOf = (r: { overall?: number | null | undefined } | undefined): number | null => (typeof r?.overall === "number" && r.overall > 0 ? Number(r.overall.toFixed(2)) : null);

function toProject(raw: z.infer<typeof rawProject>): FlnProject | null {
  const submitted = raw.time_submitted ?? raw.submitdate;
  if (submitted === undefined) return null; // without a posting time the project cannot be aged or measured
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
    upgrades: raw.upgrades ?? {},
  };
}

function toClient(raw: z.infer<typeof rawOwner>): FlnClientInfo {
  const s = raw.status ?? {};
  return {
    country: raw.country?.code ? { code: raw.country.code.toUpperCase(), name: raw.country.name ?? raw.country.code.toUpperCase() } : null,
    paymentVerified: s.payment_verified === true,
    emailVerified: s.email_verified === true,
    depositMade: s.deposit_made === true,
    identityVerified: s.identity_verified === true,
    rating: {
      entireHistory: ratingOf(raw.reputation?.entire_history),
      last12months: ratingOf(raw.reputation?.last12months),
      last3months: ratingOf(raw.reputation?.last3months),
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
}

/** Newest active projects that carry at least one of the given skills (server-side OR), newest first. */
export async function searchActiveProjects(reader: FreelancerReader, query: { skillIds: readonly number[]; limit: number }): Promise<SearchResult> {
  const res = await reader.get("/api/projects/0.1/projects/active/", {
    jobs: query.skillIds,
    limit: query.limit,
    sort_field: "time_updated",
    job_details: true,
    full_description: true,
    compact: true,
  });
  const projects: FlnProject[] = [];
  let malformed = 0;
  for (const item of listOf(res.body, "projects")) {
    const parsed = rawProject.safeParse(item);
    const project = parsed.success ? toProject(parsed.data) : null;
    if (project) projects.push(project);
    else malformed++;
  }
  return { projects, malformed, rateLimitRemaining: res.rateLimit.remaining };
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
