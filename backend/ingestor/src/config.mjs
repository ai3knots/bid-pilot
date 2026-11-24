import { readFileSync } from "node:fs";

export const DEFAULT_CONFIG_URL = new URL("../config/ingestor.config.json", import.meta.url);

const RATING_WINDOWS = ["entire_history", "last12months", "last3months"];

export function loadConfig(pathOrUrl = DEFAULT_CONFIG_URL) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(pathOrUrl, "utf8"));
  } catch (e) {
    throw new Error(`Cannot read config ${String(pathOrUrl)}: ${e.message}`);
  }
  return validateConfig(raw);
}

export function validateConfig(c) {
  const errors = [];
  const num = (v, name, { min = 0, allowNull = false } = {}) => {
    if (v === null && allowNull) return;
    if (typeof v !== "number" || !Number.isFinite(v) || v < min) errors.push(`${name} must be a number >= ${min}`);
  };
  const bool = (v, name) => { if (typeof v !== "boolean") errors.push(`${name} must be true or false`); };
  const list = (v, name) => { if (!Array.isArray(v)) errors.push(`${name} must be a list`); };

  num(c.pollIntervalSeconds, "pollIntervalSeconds", { min: 10 }); // below 10 s would burn the shared 1000/hour budget
  num(c.searchLimit, "searchLimit", { min: 1 });
  num(c.detailsBatchSize, "detailsBatchSize", { min: 1 });
  num(c.maxProjectAgeSeconds, "maxProjectAgeSeconds", { min: 1 });
  num(c.retentionDays, "retentionDays", { min: 1 });

  if (!["account", "config"].includes(c.skills?.source)) errors.push('skills.source must be "account" or "config"');
  list(c.skills?.includeIds, "skills.includeIds");
  list(c.skills?.excludeIds, "skills.excludeIds");
  list(c.skills?.excludeNames, "skills.excludeNames");
  num(c.skills?.minMatchingSkills, "skills.minMatchingSkills", { min: 1 });
  if (typeof c.skills?.minMatchRatio !== "number" || c.skills.minMatchRatio < 0 || c.skills.minMatchRatio > 1) {
    errors.push("skills.minMatchRatio must be a number from 0 to 1");
  }
  if (c.skills?.source === "config" && !c.skills?.includeIds?.length) errors.push('skills.includeIds is empty but skills.source is "config"');

  list(c.project?.types, "project.types");
  bool(c.project?.skipLocal, "project.skipLocal");
  bool(c.project?.skipHireMe, "project.skipHireMe");
  bool(c.project?.skipKycRequired, "project.skipKycRequired");
  list(c.project?.skipUpgrades, "project.skipUpgrades");
  num(c.project?.maxBidCount, "project.maxBidCount", { allowNull: true });

  num(c.budget?.minFixedUsd, "budget.minFixedUsd");
  num(c.budget?.minHourlyUsd, "budget.minHourlyUsd");

  for (const k of ["requirePaymentVerified", "requireEmailVerified", "requireDepositMade", "requireIdentityVerified", "allowUnratedClients"]) {
    bool(c.client?.[k], `client.${k}`);
  }
  num(c.client?.minRating, "client.minRating", { allowNull: true });
  if (!RATING_WINDOWS.includes(c.client?.ratingWindow)) errors.push(`client.ratingWindow must be one of ${RATING_WINDOWS.join(", ")}`);
  list(c.client?.includeCountries, "client.includeCountries");
  list(c.client?.excludeCountries, "client.excludeCountries");

  if (errors.length) throw new Error(`Invalid config:\n - ${errors.join("\n - ")}`);
  return c;
}
