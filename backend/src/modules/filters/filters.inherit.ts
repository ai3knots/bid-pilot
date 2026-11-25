import type { FilterSettings, InheritField } from "./filters.types.js";

/** The settings each inheritable group stands for. */
const GROUPS: Record<InheritField, readonly (keyof FilterSettings)[]> = {
  payment: ["requirePaymentVerified"],
  email: ["requireEmailVerified"],
  deposit: ["requireDepositMade"],
  rating: ["minRating", "ratingWindow", "allowUnratedClients"],
  minFixed: ["minFixedUsd"],
  minHourly: ["minHourlyUsd"],
  countries: ["includeCountries", "excludeCountries"],
};

/**
 * What the AI filters actually apply: the AI set's own settings, except that every inherited group takes the bid set's
 * value ("Use account settings"). Pure, so it is tested without a database.
 */
export function applyInheritance(ai: FilterSettings, bid: FilterSettings): FilterSettings {
  const out: Record<string, unknown> = { ...ai };
  for (const group of ai.inheritFields) {
    for (const field of GROUPS[group]) out[field] = bid[field];
  }
  return out as unknown as FilterSettings;
}
