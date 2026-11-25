// Raw Freelancer API JSON in the shapes verified against the live service (Docs/BidPilot – API Findings.md).
// Tests use these to feed the real parsing code, so a change in what we read shows up as a test failure.

export interface RawProjectOptions {
  id: number;
  title?: string;
  time_submitted?: number | undefined;
  submitdate?: number | undefined;
  type?: string;
  jobs?: { id: number; name: string }[] | undefined;
  budget?: { minimum?: number; maximum?: number };
  currency?: { code: string; exchange_rate: number };
  bid_stats?: { bid_count: number; bid_avg: number | null } | undefined;
  upgrades?: Record<string, boolean>;
  local?: boolean | undefined;
  hireme?: boolean;
  is_seller_kyc_required?: boolean;
  status?: string;
  language?: string;
}

export function rawProject(o: RawProjectOptions): Record<string, unknown> {
  const has = <K extends keyof RawProjectOptions>(k: K) => Object.prototype.hasOwnProperty.call(o, k);
  return {
    id: o.id,
    title: o.title ?? `Project ${o.id}`,
    status: o.status ?? "active",
    description: "A description written by a stranger.",
    type: o.type ?? "fixed",
    currency: o.currency ?? { id: 1, code: "USD", sign: "$", exchange_rate: 1 },
    budget: o.budget ?? { minimum: 250, maximum: 750 },
    jobs: has("jobs") ? o.jobs : [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }],
    time_submitted: has("time_submitted") ? o.time_submitted : 1_795_520_610,
    submitdate: o.submitdate,
    bid_stats: has("bid_stats") ? o.bid_stats : { bid_count: 2, bid_avg: null },
    upgrades: o.upgrades ?? { NDA: false, sealed: false, nonpublic: false, qualified: false, pf_only: false, featured: false },
    local: has("local") ? o.local : false,
    hireme: o.hireme ?? false,
    is_seller_kyc_required: o.is_seller_kyc_required ?? false,
    seo_url: "category/slug",
    language: o.language ?? "en",
  };
}

export interface RawDetailsOptions {
  country?: { code: string; name: string } | null;
  rating?: { entire?: number; y1?: number; m3?: number };
  reviewCount?: { entire?: number; y1?: number; m3?: number };
  status?: Partial<Record<"payment_verified" | "email_verified" | "deposit_made" | "identity_verified", boolean>>;
  upgrades?: Record<string, boolean>;
  noOwner?: boolean;
}

export function rawDetails(id: number, o: RawDetailsOptions): Record<string, unknown> {
  const r = (overall: number | undefined, reviewCount: number | undefined) => ({
    overall: overall ?? 0,
    review_count: reviewCount ?? 0,
    ontime: 0,
    category_ratings: { communication: 0 },
  });
  return {
    id,
    upgrades: o.upgrades ?? { pf_only: false },
    ...(o.noOwner
      ? {}
      : {
          owner_info: {
            city: "Somewhere",
            ...(o.country === null ? {} : { country: o.country ?? { code: "us", name: "United States" } }),
            reputation: {
              entire_history: r(o.rating?.entire, o.reviewCount?.entire),
              last12months: r(o.rating?.y1, o.reviewCount?.y1),
              last3months: r(o.rating?.m3, o.reviewCount?.m3),
              earnings_score: 0,
            },
            status: { payment_verified: true, email_verified: true, deposit_made: true, identity_verified: false, ...o.status },
          },
        }),
  };
}
