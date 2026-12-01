// The rules that decide whether a project is worth a bid for an account. Pure: facts in, reasons out; no database, no
// network, no clock (time is a parameter). Every reason found is returned, not just the first, so the feed can say why.
//
// Two stages, because the search result carries no client data and under-reports Preferred-only projects:
//   stage 1 uses the project alone and is free; stage 2 needs the details call (client and authoritative upgrade flags).
import type { ExcludedKeyword } from "../filters/index.js";
import type { ClientFacts, ProjectFacts } from "../projects/index.js";
import { detectOnSite } from "./matching.onsite.js";
import { REASON, type MatchProfile, type Reason, type Stage1Result, type Stage2Result } from "./matching.types.js";

/** Project types BidPilot bids on. Hourly bids are sent like fixed ones, with an hourly rate as the amount; how Freelancer reads them is unverified. */
export const SUPPORTED_TYPES = ["fixed", "hourly"] as const;

/**
 * Upgrades that make a project unsuitable or impossible: NDA, sealed and non-public projects hide information or are
 * invitation-based, "qualified" needs a qualification the account may lack. These are fixed safety rules in v1, not
 * per-account settings.
 */
export const BLOCKED_UPGRADES = ["NDA", "sealed", "nonpublic", "qualified"] as const;

const reason = (code: Reason["code"], message: string): Reason => ({ code, message });

export function projectAgeSeconds(project: Pick<ProjectFacts, "postedAt">, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - project.postedAt.getTime()) / 1000));
}

/** The top of the project's budget range in USD (the PRD compares against the top of the range), or null if it cannot be converted. */
export function budgetUsd(project: Pick<ProjectFacts, "budgetMin" | "budgetMax" | "exchangeRate">): number | null {
  const top = project.budgetMax ?? project.budgetMin;
  if (top === null || project.exchangeRate === null || project.exchangeRate <= 0) return null;
  return top * project.exchangeRate;
}

/** The first excluded keyword found in the part of the project its rule looks at (case-insensitive), or null. */
export function firstExcludedKeyword(project: Pick<ProjectFacts, "title" | "description">, rules: readonly ExcludedKeyword[]): ExcludedKeyword | null {
  if (!rules.length) return null;
  const title = project.title.toLowerCase();
  const description = project.description.toLowerCase();
  for (const rule of rules) {
    const word = rule.keyword.trim().toLowerCase();
    if (!word) continue;
    if ((rule.scope !== "description" && title.includes(word)) || (rule.scope !== "title" && description.includes(word))) return rule;
  }
  return null;
}

/** Stage 1: decided from the search result alone. */
export function evaluateStage1(project: ProjectFacts, profile: MatchProfile, now: Date, maxAgeSeconds: number): Stage1Result {
  const reasons: Reason[] = [];
  const f = profile.filters;

  if (project.status !== null && project.status !== "active") reasons.push(reason(REASON.STATUS_NOT_ACTIVE, `status is "${project.status}"`));
  if (!(SUPPORTED_TYPES as readonly string[]).includes(project.type)) reasons.push(reason(REASON.TYPE_NOT_SUPPORTED, `project type "${project.type}" is not supported`));

  const age = projectAgeSeconds(project, now);
  if (age > maxAgeSeconds) reasons.push(reason(REASON.TOO_OLD, `posted ${age}s ago, limit is ${maxAgeSeconds}s`));

  if (project.isLocal) reasons.push(reason(REASON.LOCAL_JOB, "local job"));
  if (project.isHireMe) reasons.push(reason(REASON.HIRE_ME, "hire-me project"));
  if (project.sellerKycRequired) reasons.push(reason(REASON.KYC_REQUIRED, "identity verification (KYC) required to bid"));
  for (const name of BLOCKED_UPGRADES) {
    if (project.upgrades[name]) reasons.push(reason(REASON.UPGRADE_BLOCKED, `project has the ${name} upgrade`));
  }

  // One matching skill is enough for Freelancer to accept a bid (PRD FR-018), but an excluded skill always blocks (FR-013).
  const matched = project.skills.filter((s) => profile.includedSkillIds.has(s.id));
  const excluded = project.skills.filter((s) => profile.excludedSkillIds.has(s.id));
  if (!matched.length) {
    reasons.push(reason(REASON.NO_MATCHING_SKILL, "none of the project's skills is one of the account's skills"));
  } else if (matched.length < f.minMatchingSkills) {
    reasons.push(reason(REASON.TOO_FEW_SKILLS, `${matched.length} of ${project.skills.length} skills match, at least ${f.minMatchingSkills} needed`));
  } else if (matched.length / project.skills.length < f.minMatchRatio) {
    reasons.push(reason(REASON.LOW_SKILL_RATIO, `${matched.length} of ${project.skills.length} skills match, ${Math.round(f.minMatchRatio * 100)}% needed`));
  }
  if (excluded.length) reasons.push(reason(REASON.EXCLUDED_SKILL, `excluded skill: ${excluded.map((s) => s.name).join(", ")}`));

  // The project's own details: its language, the currency it is priced in, and words the account does not want to see.
  if (project.language !== null && f.excludeLanguages.includes(project.language.toLowerCase())) reasons.push(reason(REASON.LANGUAGE_EXCLUDED, `the project's language (${project.language}) is excluded`));
  if (f.excludeCurrencies.includes(project.currencyCode.toUpperCase())) reasons.push(reason(REASON.CURRENCY_EXCLUDED, `the project is priced in an excluded currency (${project.currencyCode})`));
  const hit = firstExcludedKeyword(project, f.excludedKeywords);
  if (hit) reasons.push(reason(REASON.KEYWORD_EXCLUDED, `the ${hit.scope === "both" ? "title or description" : hit.scope} contains an excluded keyword: "${hit.keyword}"`));

  // Work that needs someone there in person cannot be done from a screen, whatever the skills say. Fixed rule, like the blocked upgrades.
  const onSite = detectOnSite(project);
  if (onSite.onSite) reasons.push(reason(REASON.ON_SITE_REQUIRED, `the project seems to need physical presence (${onSite.signals.join(", ")})`));

  const usd = budgetUsd(project);
  const threshold = project.type === "hourly" ? f.minHourlyUsd : f.minFixedUsd;
  if (usd === null) reasons.push(reason(REASON.BUDGET_UNCONVERTIBLE, "the budget cannot be converted to USD"));
  else if (usd < threshold) reasons.push(reason(REASON.BUDGET_TOO_LOW, `budget is about ${Math.round(usd)} USD, minimum is ${threshold}`));

  return { pass: reasons.length === 0, reasons, matchedSkills: matched, budgetUsd: usd };
}

/** Stage 2: the client's details and the authoritative upgrade flags. */
export function evaluateStage2(client: ClientFacts | null, profile: MatchProfile): Stage2Result {
  const reasons: Reason[] = [];
  const f = profile.filters;

  if (!client) {
    return { pass: false, reasons: [reason(REASON.NO_CLIENT_INFO, "Freelancer returned no client information")] };
  }

  // Search results report pf_only as false even when it is true; only the details call is authoritative.
  if (client.upgrades["pf_only"]) reasons.push(reason(REASON.PREFERRED_ONLY, "only Preferred Freelancers can bid"));
  for (const name of BLOCKED_UPGRADES) {
    if (client.upgrades[name]) reasons.push(reason(REASON.UPGRADE_BLOCKED, `project has the ${name} upgrade`));
  }

  if (f.requirePaymentVerified && !client.paymentVerified) reasons.push(reason(REASON.PAYMENT_NOT_VERIFIED, "client's payment method is not verified"));
  if (f.requireEmailVerified && !client.emailVerified) reasons.push(reason(REASON.EMAIL_NOT_VERIFIED, "client's email is not verified"));
  if (f.requireDepositMade && !client.depositMade) reasons.push(reason(REASON.NO_DEPOSIT, "client has made no deposit"));
  if (f.requireIdentityVerified && !client.identityVerified) reasons.push(reason(REASON.IDENTITY_NOT_VERIFIED, "client's identity is not verified"));

  if (f.minRating !== null) {
    const rating = f.ratingWindow === "last12months" ? client.rating.last12months : f.ratingWindow === "last3months" ? client.rating.last3months : client.rating.entireHistory;
    if (rating === null) {
      if (!f.allowUnratedClients) reasons.push(reason(REASON.CLIENT_UNRATED, "client has no reviews yet"));
    } else if (rating < f.minRating) {
      reasons.push(reason(REASON.RATING_TOO_LOW, `rating ${rating} is below ${f.minRating}`));
    }
  }

  if (f.minClientReviews > 0) {
    const reviews = client.reviewCount.entireHistory;
    // Freelancer omits review counts for unrated or incomplete owner_info records; skip the floor when unknown so it never blocks all projects.
    if (reviews !== null && reviews < f.minClientReviews) {
      reasons.push(reason(REASON.TOO_FEW_REVIEWS, `client has ${reviews} reviews, at least ${f.minClientReviews} needed`));
    }
  }

  if (client.username && f.blockedClientUsernames.includes(client.username.toLowerCase())) {
    reasons.push(reason(REASON.CLIENT_BLOCKED, `client username is blocked (${client.username})`));
  }

  const country = client.countryCode?.toUpperCase() ?? null;
  if (country && f.excludeCountries.includes(country)) reasons.push(reason(REASON.COUNTRY_EXCLUDED, `client is in an excluded country (${country})`));
  if (f.includeCountries.length && (!country || !f.includeCountries.includes(country))) {
    reasons.push(reason(REASON.COUNTRY_NOT_ALLOWED, `client's country (${country ?? "unknown"}) is not in the allowed list`));
  }

  return { pass: reasons.length === 0, reasons };
}
