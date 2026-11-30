import { ConflictError, NotFoundError } from "../../shared/errors/appError.js";
import type { KillSwitch, KillSwitchStatus } from "../../infra/redis/killSwitch.js";
import type { AccountsService, AccountView, AdminAccountView } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import { toAdminUser, type AdminUser, type UsersService } from "../users/index.js";
import type { AdminUserRow, PollerStatus, PollerStatusSource, UserSessions } from "./admin.types.js";

export interface KillSwitchOverview {
  global: KillSwitchStatus;
  accounts: { accountId: number; reason: string | null; at: string | null }[];
}

/** What the administrator side needs besides the kill switch, accounts and audit. */
export interface AdminUsersDeps {
  users: UsersService;
  sessions: UserSessions;
  poller: PollerStatusSource;
}

/**
 * Things only an administrator does: the emergency stop for automated bidding, and looking after the people who use BidPilot
 * (creating them, disabling them, resetting a password or two-factor sign-in, connecting a Freelancer account for them).
 * Every use is audited with who did it. An administrator still cannot open another person's account pages (those stay 404);
 * they see an overview with no tokens in it.
 */
export class AdminService {
  constructor(
    private readonly kill: KillSwitch,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
    private readonly deps: AdminUsersDeps,
  ) {}

  // ---- the kill switch ---------------------------------------------------------------------------------------------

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

  // ---- people ------------------------------------------------------------------------------------------------------

  async listUsers(): Promise<AdminUserRow[]> {
    const [users, accounts] = await Promise.all([this.deps.users.list(), this.accounts.listAll()]);
    const counts = new Map<number, number>();
    for (const a of accounts) counts.set(a.ownerUserId, (counts.get(a.ownerUserId) ?? 0) + 1);
    return users.map((u) => ({ ...toAdminUser(u), accountCount: counts.get(u.id) ?? 0 }));
  }

  /** Creates a person with a first password the administrator chose. They must replace it when they first sign in. */
  async createUser(actorUserId: number, input: { email: string; password: string; role: "admin" | "operator" }): Promise<AdminUser> {
    const user = await this.deps.users.create({ ...input, mustChangePassword: true, createdBy: actorUserId });
    await this.audit.record({ actorUserId, action: "user.created", details: { userId: user.id, role: user.role } });
    return toAdminUser(user);
  }

  /**
   * Changes a person's role or switches their sign-in off or on. Disabling signs them out everywhere, closes their live
   * streams and pauses their accounts (nothing bids, polls or imports for them); enabling resumes the accounts that were paused
   * because of the disable. The last active administrator can be neither demoted nor disabled.
   */
  async updateUser(actorUserId: number, userId: number, change: { role?: "admin" | "operator" | undefined; disabled?: boolean | undefined }): Promise<AdminUser> {
    let user = await this.requireUser(userId);
    if (change.role !== undefined && change.role !== user.role) {
      user = await this.deps.users.setRole(userId, change.role);
      await this.audit.record({ actorUserId, action: "user.role_changed", details: { userId, role: change.role } });
    }
    const isDisabled = user.disabledAt !== null;
    if (change.disabled !== undefined && change.disabled !== isDisabled) {
      user = await this.deps.users.setDisabled(userId, change.disabled);
      if (change.disabled) {
        await this.deps.sessions.endAll(userId);
        await this.accounts.pauseForDisabledOwner(userId, actorUserId);
        await this.audit.record({ actorUserId, action: "user.disabled", details: { userId } });
      } else {
        await this.accounts.resumeForEnabledOwner(userId, actorUserId);
        await this.audit.record({ actorUserId, action: "user.enabled", details: { userId } });
      }
    }
    return toAdminUser(user);
  }

  /** Sets a password the administrator chose: the person is signed out everywhere and must replace it at the next sign-in. */
  async resetPassword(actorUserId: number, userId: number, password: string): Promise<void> {
    await this.requireUser(userId);
    await this.deps.users.setPassword(userId, password, true);
    await this.deps.sessions.endAll(userId);
    await this.audit.record({ actorUserId, action: "user.password_reset", details: { userId } });
  }

  /** For a person who lost their phone: sign-in goes back to the password alone, and they can set two-factor up again. */
  async resetTwoFactor(actorUserId: number, userId: number): Promise<void> {
    await this.requireUser(userId);
    await this.deps.users.clearTotp(userId);
    await this.deps.sessions.endAll(userId);
    await this.audit.record({ actorUserId, action: "user.2fa_reset", details: { userId } });
  }

  /** Connects a Freelancer account for a person (or replaces the token of one they already have). */
  async connectAccount(actorUserId: number, userId: number, input: { token: string; label?: string | undefined; generatedAt?: Date | undefined }): Promise<AccountView> {
    const user = await this.requireUser(userId);
    if (user.disabledAt !== null) throw new ConflictError("Enable this person before connecting an account for them.", { code: "USER_DISABLED" });
    return this.accounts.connect(userId, input, actorUserId);
  }

  listAccounts(): Promise<AdminAccountView[]> {
    return this.accounts.listAll();
  }

  /** Whether the shared poller is using the system token, and whether Freelancer is accepting it. */
  pollerStatus(): Promise<PollerStatus> {
    return this.deps.poller();
  }

  private async requireUser(userId: number) {
    const user = await this.deps.users.findById(userId);
    if (!user) throw new NotFoundError("User not found");
    return user;
  }
}
