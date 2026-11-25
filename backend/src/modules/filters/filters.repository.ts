import { and, eq } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { filterSets } from "./filters.schema.js";
import type { FilterKind, FilterSettings, InheritField, StoredFilter } from "./filters.types.js";

type Row = typeof filterSets.$inferSelect;

const toStored = (r: Row): StoredFilter => ({
  kind: r.kind,
  includeCountries: r.includeCountries,
  excludeCountries: r.excludeCountries,
  requirePaymentVerified: r.requirePaymentVerified,
  requireEmailVerified: r.requireEmailVerified,
  requireDepositMade: r.requireDepositMade,
  requireIdentityVerified: r.requireIdentityVerified,
  minRating: numericToNumber(r.minRating),
  ratingWindow: r.ratingWindow,
  allowUnratedClients: r.allowUnratedClients,
  minFixedUsd: numericToNumber(r.minFixedUsd) ?? 0,
  minHourlyUsd: numericToNumber(r.minHourlyUsd) ?? 0,
  minMatchingSkills: r.minMatchingSkills,
  minMatchRatio: numericToNumber(r.minMatchRatio) ?? 0,
  excludeLanguages: r.excludeLanguages,
  excludeCurrencies: r.excludeCurrencies,
  excludedKeywords: r.excludedKeywords,
  blockedClientUsernames: r.blockedClientUsernames,
  minClientReviews: r.minClientReviews,
  inheritFields: r.inheritFields as InheritField[],
});

/** The stored settings without the kind, as the rules and the API use them. */
export const settingsOf = ({ kind: _kind, ...settings }: StoredFilter): FilterSettings => settings;

export class FiltersRepository {
  /** Reads the set (creating it if need be) and locks the row until the transaction ends, so a partial update cannot lose a concurrent one. */
  async getForUpdate(exec: Executor, accountId: number, kind: FilterKind): Promise<StoredFilter> {
    await this.getOrCreate(exec, accountId, kind);
    const [row] = await exec.select().from(filterSets).where(and(eq(filterSets.accountId, accountId), eq(filterSets.kind, kind))).limit(1).for("update");
    if (!row) throw new Error("filter set was not created");
    return toStored(row);
  }

  /** A filter set is created with defaults the first time it is read. */
  async getOrCreate(exec: Executor, accountId: number, kind: FilterKind): Promise<StoredFilter> {
    await exec.insert(filterSets).values({ accountId, kind }).onConflictDoNothing();
    const [row] = await exec.select().from(filterSets).where(and(eq(filterSets.accountId, accountId), eq(filterSets.kind, kind))).limit(1);
    if (!row) throw new Error("filter set was not created");
    return toStored(row);
  }

  async replace(exec: Executor, accountId: number, kind: FilterKind, s: FilterSettings): Promise<StoredFilter> {
    await this.getOrCreate(exec, accountId, kind);
    const [row] = await exec
      .update(filterSets)
      .set({
        includeCountries: s.includeCountries,
        excludeCountries: s.excludeCountries,
        requirePaymentVerified: s.requirePaymentVerified,
        requireEmailVerified: s.requireEmailVerified,
        requireDepositMade: s.requireDepositMade,
        requireIdentityVerified: s.requireIdentityVerified,
        minRating: s.minRating === null ? null : numberToNumeric(s.minRating),
        ratingWindow: s.ratingWindow,
        allowUnratedClients: s.allowUnratedClients,
        minFixedUsd: numberToNumeric(s.minFixedUsd),
        minHourlyUsd: numberToNumeric(s.minHourlyUsd),
        minMatchingSkills: s.minMatchingSkills,
        minMatchRatio: numberToNumeric(s.minMatchRatio),
        excludeLanguages: s.excludeLanguages,
        excludeCurrencies: s.excludeCurrencies,
        excludedKeywords: s.excludedKeywords,
        blockedClientUsernames: s.blockedClientUsernames,
        minClientReviews: s.minClientReviews,
        inheritFields: s.inheritFields,
      })
      .where(and(eq(filterSets.accountId, accountId), eq(filterSets.kind, kind)))
      .returning();
    if (!row) throw new Error("filter set not found");
    return toStored(row);
  }
}
