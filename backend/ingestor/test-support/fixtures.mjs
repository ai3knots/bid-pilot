import { loadConfig } from "../src/config.mjs";

export const NOW_SEC = 1_800_000_000;

/** Fresh copy of the shipped default config, with optional overrides merged one level deep. */
export function makeConfig(overrides = {}) {
  const base = structuredClone(loadConfig());
  for (const [k, v] of Object.entries(overrides)) {
    base[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...base[k], ...v } : v;
  }
  return base;
}

export const SKILLS = { python: { id: 1, name: "Python" }, node: { id: 2, name: "Node.js" }, php: { id: 3, name: "PHP" } };

/** A project that passes every default stage-1 rule. */
export function makeProject(overrides = {}) {
  return {
    id: 100,
    status: "active",
    type: "fixed",
    title: "Build an API",
    description: "Details",
    currency: { id: 1, code: "USD", exchange_rate: 1 },
    budget: { minimum: 250, maximum: 750 },
    time_submitted: NOW_SEC - 20,
    submitdate: NOW_SEC - 20,
    local: false,
    hireme: false,
    nonpublic: false,
    is_seller_kyc_required: false,
    bid_stats: { bid_count: 0 },
    upgrades: { NDA: false, sealed: false, nonpublic: false, qualified: false, pf_only: false },
    jobs: [SKILLS.python, SKILLS.php],
    ...overrides,
  };
}

/** The details-call view of a project: real upgrade flags plus owner_info. */
export function makeDetails(id, { status = {}, country = "us", overall = 4.8, upgrades = {} } = {}) {
  return {
    id,
    upgrades: { NDA: false, sealed: false, nonpublic: false, qualified: false, pf_only: false, ...upgrades },
    owner_info: {
      country: { code: country, name: country.toUpperCase() },
      status: { payment_verified: true, email_verified: true, deposit_made: true, identity_verified: false, ...status },
      reputation: { entire_history: { overall }, last12months: { overall }, last3months: { overall } },
    },
  };
}

export const accountSkills = [SKILLS.python, SKILLS.node];
