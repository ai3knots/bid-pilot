import type { Db } from "../../infra/db/client.js";
import type { AuditService } from "../audit/index.js";
import type { FiltersRepository } from "./filters.repository.js";
import type { FilterKind, FilterSettings, FilterView } from "./filters.types.js";

export class FiltersService {
  constructor(
    private readonly db: Db,
    private readonly repo: FiltersRepository,
    private readonly audit: AuditService,
  ) {}

  get(accountId: number, kind: FilterKind): Promise<FilterView> {
    return this.repo.getOrCreate(this.db, accountId, kind);
  }

  async replace(actorUserId: number, accountId: number, kind: FilterKind, settings: FilterSettings): Promise<FilterView> {
    const view = await this.repo.replace(this.db, accountId, kind, settings);
    await this.audit.record({ actorUserId, accountId, action: "filters.updated", details: { kind } });
    return view;
  }
}
