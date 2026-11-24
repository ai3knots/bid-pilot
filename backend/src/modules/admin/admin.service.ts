import { NotFoundError } from "../../shared/errors/appError.js";
import type { KillSwitch, KillSwitchStatus } from "../../infra/redis/killSwitch.js";
import type { AccountsService } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";

export interface KillSwitchOverview {
  global: KillSwitchStatus;
  accounts: { accountId: number; reason: string | null; at: string | null }[];
}

/** The emergency stop for automated bidding. Every use is audited with who did it and why. */
export class AdminService {
  constructor(
    private readonly kill: KillSwitch,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
  ) {}

  async overview(): Promise<KillSwitchOverview> {
    const { global, accountIds } = await this.kill.overview();
    const accounts = await Promise.all(accountIds.map(async (accountId) => ({ accountId, ...(await this.kill.status(accountId)) })));
    return { global, accounts: accounts.map((a) => ({ accountId: a.accountId, reason: a.reason, at: a.at })) };
  }

  async activate(actorUserId: number, scope: { accountId?: number | undefined }, reason: string): Promise<KillSwitchOverview> {
    await this.requireAccount(scope.accountId);
    await this.kill.activate(scope.accountId === undefined ? {} : { accountId: scope.accountId }, reason);
    await this.audit.record({ actorUserId, accountId: scope.accountId ?? null, action: "killswitch.activated", details: { scope: scope.accountId === undefined ? "global" : "account", reason } });
    return this.overview();
  }

  async clear(actorUserId: number, scope: { accountId?: number | undefined }): Promise<KillSwitchOverview> {
    await this.requireAccount(scope.accountId);
    await this.kill.clear(scope.accountId === undefined ? {} : { accountId: scope.accountId });
    await this.audit.record({ actorUserId, accountId: scope.accountId ?? null, action: "killswitch.cleared", details: { scope: scope.accountId === undefined ? "global" : "account" } });
    return this.overview();
  }

  private async requireAccount(accountId: number | undefined): Promise<void> {
    if (accountId !== undefined && !(await this.accounts.findById(accountId))) throw new NotFoundError("Account not found");
  }
}
