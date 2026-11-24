// Pure filter functions: no network, no database, no clock (time is passed in). Easy to test.
//
// Stage 1 uses only the search result (cheap, free of extra API calls).
// Stage 2 uses the details call (owner_info + upgrade_details) and decides the final outcome.
//
// Findings these rules rely on (see Docs/BidPilot – API Findings.md):
//  - Search results report upgrades.pf_only as false even when it is true. Only the details call with
//    upgrade_details returns the real value, so `pf_only` is checked in stage 2 only.
//  - Client data (country, verification flags, ratings) exists only in owner_info on the details call.
//  - A project can have any currency; `currency.exchange_rate` converts it to USD (USD = amount * rate).

const lc = (s) => String(s ?? "").toLowerCase();

/** Converts an amount to USD using the project's own currency object. Returns null if it cannot. */
export function toUsd(amount, currency) {
  const rate = currency?.exchange_rate;
  if (typeof amount !== "number" || typeof rate !== "number") return null;
  return amount * rate;
}

/** Builds the per-run skill sets from the config and the account's own skills. */
export function buildSkillContext(config, accountSkills = []) {
  const includeIds = new Set(
    config.skills.source === "config" || config.skills.includeIds.length
      ? config.skills.includeIds
      : accountSkills.map((s) => s.id),
  );
  const excludeIds = new Set(config.skills.excludeIds);
  const excludeNames = new Set(config.skills.excludeNames.map(lc));
  return { includeIds, excludeIds, excludeNames };
}

export function projectAgeSeconds(project, nowSec) {
  const submitted = project.time_submitted ?? project.submitdate;
  return typeof submitted === "number" ? nowSec - submitted : null;
}

/** Stage 1: search-result checks. Returns every reason found, not just the first. */
export function evaluateStage1(project, skillCtx, config, nowSec) {
  const reasons = [];
  const p = config.project;

  if (project.status && project.status !== "active") reasons.push(`status ${project.status}`);
  if (!p.types.includes(project.type)) reasons.push(`type ${project.type}`);

  const age = projectAgeSeconds(project, nowSec);
  if (age !== null && age > config.maxProjectAgeSeconds) reasons.push(`older than ${config.maxProjectAgeSeconds}s (${age}s)`);

  if (p.skipLocal && project.local) reasons.push("local job");
  if (p.skipHireMe && project.hireme) reasons.push("hire-me project");
  if (p.skipKycRequired && project.is_seller_kyc_required) reasons.push("seller KYC required");
  if (p.maxBidCount !== null && (project.bid_stats?.bid_count ?? 0) > p.maxBidCount) {
    reasons.push(`already ${project.bid_stats.bid_count} bids`);
  }
  for (const name of p.skipUpgrades) {
    if (name === "pf_only") continue; // unreliable in search results; checked in stage 2
    if (project.upgrades?.[name]) reasons.push(`upgrade ${name}`);
  }

  // Skills: one matching skill is enough (a partial match can bid), but an excluded skill always blocks (PRD FR-013).
  const jobs = project.jobs ?? [];
  const matched = jobs.filter((j) => skillCtx.includeIds.has(j.id));
  const excluded = jobs.filter((j) => skillCtx.excludeIds.has(j.id) || skillCtx.excludeNames.has(lc(j.name)));
  const { minMatchingSkills, minMatchRatio } = config.skills;
  if (!matched.length) reasons.push("no matching skill");
  else if (matched.length < minMatchingSkills) reasons.push(`only ${matched.length} of ${jobs.length} skills match (need ${minMatchingSkills})`);
  else if (matched.length / jobs.length < minMatchRatio) reasons.push(`only ${matched.length} of ${jobs.length} skills match (need ${Math.round(minMatchRatio * 100)}%)`);
  if (excluded.length) reasons.push(`excluded skill: ${excluded.map((j) => j.name).join(", ")}`);

  // Budget, compared in USD against the upper end of the range.
  const top = project.budget?.maximum ?? project.budget?.minimum;
  const usd = toUsd(top, project.currency);
  const threshold = project.type === "hourly" ? config.budget.minHourlyUsd : config.budget.minFixedUsd;
  if (usd === null) reasons.push("budget cannot be converted to USD");
  else if (usd < threshold) reasons.push(`budget ${usd.toFixed(0)} USD < ${threshold}`);

  return {
    pass: reasons.length === 0,
    reasons,
    matchedSkills: matched.map((j) => j.name),
    totalSkills: jobs.length,
    budgetUsd: usd,
  };
}

/** Short, log-safe client summary. */
export function summariseClient(ownerInfo, ratingWindow = "entire_history") {
  if (!ownerInfo) return null;
  const s = ownerInfo.status ?? {};
  const overall = ownerInfo.reputation?.[ratingWindow]?.overall;
  // A client with no reviews yet comes back as overall 0 (seen live), not as a missing value.
  // Treat 0 as "unrated" so a minimum-rating rule does not reject every new client.
  const rating = typeof overall === "number" && overall > 0 ? overall : null;
  return {
    country: ownerInfo.country?.code ? String(ownerInfo.country.code).toUpperCase() : null,
    payment: !!s.payment_verified,
    email: !!s.email_verified,
    deposit: !!s.deposit_made,
    identity: !!s.identity_verified,
    rating: rating === null ? null : Number(rating.toFixed(2)),
  };
}

export function formatClient(c) {
  if (!c) return "client: unknown";
  const yn = (b) => (b ? "Y" : "N");
  return `client: ${c.country ?? "??"} pay=${yn(c.payment)} email=${yn(c.email)} dep=${yn(c.deposit)} id=${yn(c.identity)} rating=${c.rating ?? "none"}`;
}

/** Stage 2: details-call checks (client rules and the authoritative upgrade flags). */
export function evaluateStage2(details, config) {
  const reasons = [];
  const c = config.client;

  for (const name of config.project.skipUpgrades) {
    if (details?.upgrades?.[name]) reasons.push(name === "pf_only" ? "Preferred Freelancers only" : `upgrade ${name}`);
  }

  const owner = details?.owner_info;
  const client = summariseClient(owner, c.ratingWindow);
  if (!owner) {
    reasons.push("no client info returned");
    return { pass: false, reasons, client };
  }

  if (c.requirePaymentVerified && !client.payment) reasons.push("payment not verified");
  if (c.requireEmailVerified && !client.email) reasons.push("email not verified");
  if (c.requireDepositMade && !client.deposit) reasons.push("no deposit made");
  if (c.requireIdentityVerified && !client.identity) reasons.push("identity not verified");

  if (c.minRating !== null) {
    if (client.rating === null) {
      if (!c.allowUnratedClients) reasons.push("client has no rating");
    } else if (client.rating < c.minRating) {
      reasons.push(`rating ${client.rating} < ${c.minRating}`);
    }
  }

  const code = lc(client.country);
  const include = c.includeCountries.map(lc);
  const exclude = c.excludeCountries.map(lc);
  if (exclude.includes(code)) reasons.push(`country ${client.country} excluded`);
  if (include.length && !include.includes(code)) reasons.push(`country ${client.country ?? "unknown"} not in allowed list`);

  return { pass: reasons.length === 0, reasons, client };
}
