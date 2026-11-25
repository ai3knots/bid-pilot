import { withTransaction, type Db } from "../../infra/db/client.js";
import { compact } from "../../shared/domain/object.js";
import { ValidationError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import { countryOverlap } from "./filters.dto.js";
import { applyInheritance } from "./filters.inherit.js";
import { settingsOf, type FiltersRepository } from "./filters.repository.js";
import type { FilterKind, FilterSettings, FilterView, StoredFilter } from "./filters.types.js";

export class FiltersService {
  constructor(
    private readonly db: Db,
    private readonly repo: FiltersRepository,
    private readonly audit: AuditService,
  ) {}

  /** The stored set and what is actually applied (they differ only for an `ai` set that takes some groups from the `bid` set). */
  async get(accountId: number, kind: FilterKind): Promise<FilterView> {
    return this.view(accountId, await this.repo.getOrCreate(this.db, accountId, kind));
  }

  /** The settings the matching rules apply: the stored ones, with an `ai` set's inherited groups taken from the `bid` set. */
  async effective(accountId: number, kind: FilterKind): Promise<FilterSettings> {
    return (await this.get(accountId, kind)).effective;
  }

  /**
   * Changes only the fields sent. The row is locked while it is read and written, so two pages saving two different
   * fields at once keep both, and the include/exclude country rule is checked on the merged result.
   */
  async patch(actorUserId: number, accountId: number, kind: FilterKind, patch: Partial<FilterSettings>): Promise<FilterView> {
    const stored = await withTransaction(this.db, async (tx) => {
      const merged: FilterSettings = { ...settingsOf(await this.repo.getForUpdate(tx, accountId, kind)), ...compact(patch) };
      assertValid(kind, merged);
      return this.repo.replace(tx, accountId, kind, merged);
    });
    await this.audit.record({ actorUserId, accountId, action: "filters.updated", details: { kind, fields: Object.keys(compact(patch)) } });
    return this.view(accountId, stored);
  }

  async replace(actorUserId: number, accountId: number, kind: FilterKind, settings: FilterSettings): Promise<FilterView> {
    assertValid(kind, settings);
    const stored = await this.repo.replace(this.db, accountId, kind, settings);
    await this.audit.record({ actorUserId, accountId, action: "filters.updated", details: { kind } });
    return this.view(accountId, stored);
  }

  private async view(accountId: number, stored: StoredFilter): Promise<FilterView> {
    if (stored.kind === "bid") return { ...stored, effective: settingsOf(stored) };
    const bid = await this.repo.getOrCreate(this.db, accountId, "bid");
    return { ...stored, effective: applyInheritance(settingsOf(stored), settingsOf(bid)) };
  }
}

/** Rules that need the whole set and its kind, so they cannot live in the field validators. */
function assertValid(kind: FilterKind, s: FilterSettings): void {
  const overlap = countryOverlap(s);
  if (overlap.length) throw new ValidationError([{ path: "excludeCountries", message: `also listed as included: ${overlap.join(", ")}` }]);
  if (kind === "bid" && s.inheritFields.length) throw new ValidationError([{ path: "inheritFields", message: "only the ai filters can take settings from the bid filters" }]);
}
