import { and, eq } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { filterSets } from "./filters.schema.js";
import type { FilterKind, FilterSettings, FilterView } from "./filters.types.js";

type Row = typeof filterSets.$inferSelect;

const toView = (r: Row): FilterView => ({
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
});

export class FiltersRepository {
  /** A filter set is created with defaults the first time it is read. */
  async getOrCreate(exec: Executor, accountId: number, kind: FilterKind): Promise<FilterView> {
    await exec.insert(filterSets).values({ accountId, kind }).onConflictDoNothing();
    const [row] = await exec.select().from(filterSets).where(and(eq(filterSets.accountId, accountId), eq(filterSets.kind, kind))).limit(1);
    if (!row) throw new Error("filter set was not created");
    return toView(row);
  }

  async replace(exec: Executor, accountId: number, kind: FilterKind, s: FilterSettings): Promise<FilterView> {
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
      })
      .where(and(eq(filterSets.accountId, accountId), eq(filterSets.kind, kind)))
      .returning();
    if (!row) throw new Error("filter set not found");
    return toView(row);
  }
}
