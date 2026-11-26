import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import type { TokenVault } from "../../infra/crypto/tokenVault.js";
import { FlnError, type FreelancerReader, type ReaderFactory } from "../../infra/freelancer/reader.js";
import type { Logger } from "../../infra/logging/logger.js";
import { ConflictError, NotFoundError, PreconditionFailedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import type { AccountPatch, AccountsRepository } from "./accounts.repository.js";
import { EXPIRY_WARNING_DAYS, OWNER_DISABLED_REASON, type AccountRecord, type AccountView, type AdminAccountView, type ProfileSkill, type ProfileSkillsSink, type TokenRecord, type TokenStatus } from "./accounts.types.js";

const DAY_MS = 86_400_000;

export interface AccountsDeps {
  db: Db;
  repo: AccountsRepository;
  vault: TokenVault;
  readers: ReaderFactory;
  audit: AuditService;
  logger: Logger;
  skills: ProfileSkillsSink;
  /** Wraps the account's reader so its calls count against the Freelancer rate budget. Omitted in tests that do not need it. */
  limitReader?: (reader: FreelancerReader, accountId: number) => FreelancerReader;
  tokenLifetimeDays: number;
  now?: () => Date;
}

interface SelfResult {
  id: number;
  skills: ProfileSkill[];
}

export class AccountsService {
  private readonly now: () => Date;
  constructor(private readonly deps: AccountsDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---- reading -----------------------------------------------------------------------------------------------

  async list(userId: number): Promise<AccountView[]> {
    const rows = await this.deps.repo.listByUser(this.deps.db, userId);
    return Promise.all(rows.map((r) => this.view(r)));
  }

  /** Every account of every user, with its owner, for the administrator's overview. Token status only, never the token. */
  async listAll(): Promise<AdminAccountView[]> {
    const rows = await this.deps.repo.listAllWithOwner(this.deps.db);
    return Promise.all(rows.map(async (r) => ({ ...(await this.view(r.account)), ownerUserId: r.account.userId, ownerEmail: r.ownerEmail })));
  }

  /** The owner was disabled: their active accounts stop (nothing bids, polls or imports for them). Returns the account ids. */
  async pauseForDisabledOwner(userId: number, actorUserId: number): Promise<number[]> {
    const ids = await this.deps.repo.pauseActiveOfUser(this.deps.db, userId, OWNER_DISABLED_REASON);
    for (const accountId of ids) await this.deps.audit.record({ actorUserId, accountId, action: "account.owner_disabled", details: {} });
    return ids;
  }

  /** The owner was enabled again: accounts paused because of the disable (and only those) become active. Returns the account ids. */
  async resumeForEnabledOwner(userId: number, actorUserId: number): Promise<number[]> {
    const ids = await this.deps.repo.resumePausedOfUser(this.deps.db, userId, OWNER_DISABLED_REASON);
    for (const accountId of ids) await this.deps.audit.record({ actorUserId, accountId, action: "account.owner_enabled", details: {} });
    return ids;
  }

  /** Every account that can be bid from right now (active, with an unexpired token). Used by the background workers. */
  listActive(): Promise<AccountRecord[]> {
    return this.deps.repo.listWithUsableToken(this.deps.db, this.now());
  }

  /** Any account by id, for background workers that act on behalf of the system rather than a logged-in user. */
  findById(accountId: number): Promise<AccountRecord | null> {
    return this.deps.repo.findById(this.deps.db, accountId);
  }

  /**
   * The system stops an account (not the user): a Freelancer restriction we could not recognise, or repeated refusals.
   * It sets the account to `restricted` with the reason, writes an audit entry, and does not touch the token.
   */
  async restrict(accountId: number, reason: string): Promise<void> {
    await this.deps.repo.update(this.deps.db, accountId, { status: "restricted", pausedReason: reason });
    await this.deps.audit.record({ accountId, action: "account.restricted", details: { reason } });
    this.deps.logger.warn({ accountId, reason }, "account restricted by the system; automated bidding stopped");
  }

  /** The account if it belongs to the user, otherwise NotFound. Another user's account is indistinguishable from a missing one. */
  async requireOwned(userId: number, accountId: number): Promise<AccountRecord> {
    const account = await this.deps.repo.findById(this.deps.db, accountId);
    if (!account || account.userId !== userId) throw new NotFoundError("Account not found");
    return account;
  }

  async getView(userId: number, accountId: number): Promise<AccountView> {
    return this.view(await this.requireOwned(userId, accountId));
  }

  async tokenStatus(accountId: number): Promise<TokenStatus | null> {
    const token = await this.deps.repo.activeToken(this.deps.db, accountId);
    return token ? this.statusOf(token) : null;
  }

  // ---- connecting and replacing tokens -----------------------------------------------------------------------

  /**
   * Connects a Freelancer account from an access token. The token is verified with one read-only call to
   * `/users/0.1/self/` (with the `jobs` projection, the only one that returns skills), then encrypted. Only the
   * Freelancer user id and the skills are kept from the response: no name, email or other profile data.
   * Connecting an account the user already has replaces its token.
   */
  async connect(userId: number, input: { token: string; label?: string | undefined }, actorUserId: number = userId): Promise<AccountView> {
    const self = await this.verifyToken(input.token);
    const existing = await this.deps.repo.findByFreelancerUserId(this.deps.db, self.id);
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("This Freelancer account is already connected");
      return this.replaceTokenInternal(actorUserId, existing, input.token, self);
    }

    let account: AccountRecord;
    try {
      account = await withTransaction(this.deps.db, async (tx) => {
        const created = await this.deps.repo.insert(tx, {
          userId,
          freelancerUserId: self.id,
          label: input.label?.trim() || `Freelancer ${self.id}`,
          status: "active",
        });
        await this.storeToken(tx, created.id, input.token);
        await this.deps.audit.record({ actorUserId, accountId: created.id, action: "account.connected", details: { kind: "personal", ...(actorUserId === userId ? {} : { byAdmin: true }) } }, tx);
        return created;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("This Freelancer account is already connected");
      throw err;
    }
    await this.deps.skills.applyProfileSkills(account.id, self.skills);
    return this.view(account);
  }

  /** Replaces the token of an account. The new token must belong to the same Freelancer user. */
  async replaceToken(userId: number, accountId: number, token: string): Promise<AccountView> {
    const account = await this.requireOwned(userId, accountId);
    const self = await this.verifyToken(token);
    if (self.id !== account.freelancerUserId) {
      throw new ValidationError([{ path: "token", message: "This token belongs to a different Freelancer account" }]);
    }
    return this.replaceTokenInternal(userId, account, token, self);
  }

  private async replaceTokenInternal(userId: number, account: AccountRecord, token: string, self: SelfResult): Promise<AccountView> {
    const updated = await withTransaction(this.deps.db, async (tx) => {
      await this.deps.repo.revokeActiveTokens(tx, account.id);
      await this.storeToken(tx, account.id, token);
      // A fresh token ends a token-expired pause; other pauses (a restriction, the user's own) stay as they are.
      const patch: AccountPatch = account.status === "token_expired" ? { status: "active", pausedReason: null } : {};
      const row = await this.deps.repo.update(tx, account.id, patch);
      await this.deps.audit.record({ actorUserId: userId, accountId: account.id, action: "token.replaced", details: { kind: "personal" } }, tx);
      return row ?? account;
    });
    await this.deps.skills.applyProfileSkills(account.id, self.skills);
    return this.view(updated);
  }

  private async storeToken(tx: Parameters<AccountsRepository["insertToken"]>[0], accountId: number, token: string): Promise<void> {
    const sealed = this.deps.vault.seal(token, accountId);
    const expiresAt = new Date(this.now().getTime() + this.deps.tokenLifetimeDays * DAY_MS);
    await this.deps.repo.insertToken(tx, { accountId, ...sealed, kind: "personal", expiresAt });
  }

  private async verifyToken(token: string): Promise<SelfResult> {
    const reader = this.deps.readers(token);
    try {
      const res = await reader.get<{ result?: { id?: unknown; jobs?: unknown } }>("/api/users/0.1/self/", { jobs: true });
      const result = res.body?.result;
      if (typeof result?.id !== "number") throw new UpstreamError("Freelancer returned an unexpected response");
      const jobs = Array.isArray(result.jobs) ? (result.jobs as { id?: unknown; name?: unknown }[]) : [];
      const skills = jobs
        .filter((j): j is { id: number; name: string } => typeof j.id === "number" && typeof j.name === "string")
        .map((j) => ({ id: j.id, name: j.name }));
      return { id: result.id, skills };
    } catch (err) {
      if (err instanceof FlnError) {
        if (err.fatal) throw new ValidationError([{ path: "token", message: `Freelancer rejected this token (HTTP ${err.status ?? "?"})` }]);
        throw new UpstreamError("Could not reach Freelancer to verify the token", { status: err.status, retryable: err.retryable });
      }
      throw err;
    }
  }

  // ---- using a token -----------------------------------------------------------------------------------------

  /**
   * A read-only Freelancer client for the account, bound to its stored token (decrypted only here, in memory). If
   * Freelancer answers 401, the account is paused as `token_expired` and the error is rethrown.
   */
  async readerFor(accountId: number): Promise<FreelancerReader> {
    const token = await this.deps.repo.activeToken(this.deps.db, accountId);
    if (!token) throw new PreconditionFailedError("This account has no active token", { code: "NO_TOKEN" });
    if (token.expiresAt.getTime() <= this.now().getTime()) {
      await this.markTokenExpired(accountId, "token passed its expiry date");
      throw new PreconditionFailedError("The account's token has expired. Enter a new token.", { code: "TOKEN_EXPIRED" });
    }
    const raw = this.deps.readers(this.deps.vault.open(token, accountId));
    const inner = this.deps.limitReader ? this.deps.limitReader(raw, accountId) : raw;
    return {
      get: async (path, params) => {
        try {
          return await inner.get(path, params);
        } catch (err) {
          if (err instanceof FlnError && err.status === 401) await this.markTokenExpired(accountId, "Freelancer answered 401");
          throw err;
        }
      },
    };
  }

  /**
   * The decrypted token, for the one caller that must send it itself: the live bid gateway. Read-only calls use
   * `readerFor` instead and never see the token. Whoever calls this must not store or log the result.
   */
  async revealToken(accountId: number): Promise<string> {
    const token = await this.deps.repo.activeToken(this.deps.db, accountId);
    if (!token) throw new PreconditionFailedError("This account has no active token", { code: "NO_TOKEN" });
    if (token.expiresAt.getTime() <= this.now().getTime()) {
      await this.markTokenExpired(accountId, "token passed its expiry date");
      throw new PreconditionFailedError("The account's token has expired. Enter a new token.", { code: "TOKEN_EXPIRED" });
    }
    return this.deps.vault.open(token, accountId);
  }

  async markTokenExpired(accountId: number, reason: string): Promise<void> {
    const account = await this.deps.repo.findById(this.deps.db, accountId);
    if (!account || account.status === "token_expired") return;
    await this.deps.repo.update(this.deps.db, accountId, { status: "token_expired", pausedReason: reason });
    await this.deps.audit.record({ accountId, action: "token.expired", details: { reason } });
    this.deps.logger.warn({ accountId, reason }, "account token expired; account paused");
  }

  // ---- settings ----------------------------------------------------------------------------------------------

  async update(userId: number, accountId: number, patch: AccountPatch): Promise<AccountView> {
    const account = await this.requireOwned(userId, accountId);
    if (patch.status === "active" && account.status === "token_expired") {
      throw new PreconditionFailedError("Enter a new token before resuming this account", { code: "TOKEN_EXPIRED" });
    }
    if (patch.status === "active" && account.status === "restricted") {
      throw new PreconditionFailedError("This account was paused after a Freelancer restriction. Review it before resuming.", { code: "RESTRICTED" });
    }
    const resuming = patch.status === "active" ? { pausedReason: null } : {};
    const row = await this.deps.repo.update(this.deps.db, accountId, { ...patch, ...resuming });
    if (!row) throw new NotFoundError("Account not found");
    await this.deps.audit.record({ actorUserId: userId, accountId, action: "account.updated", details: { fields: Object.keys(patch).filter((k) => patch[k as keyof AccountPatch] !== undefined) } });
    return this.view(row);
  }

  // ---- presentation ------------------------------------------------------------------------------------------

  private statusOf(token: TokenRecord): TokenStatus {
    const msLeft = token.expiresAt.getTime() - this.now().getTime();
    const daysLeft = Math.max(0, Math.ceil(msLeft / DAY_MS));
    return {
      kind: token.kind,
      enteredAt: token.enteredAt.toISOString(),
      expiresAt: token.expiresAt.toISOString(),
      daysLeft,
      expired: msLeft <= 0,
      expiringSoon: msLeft > 0 && daysLeft <= EXPIRY_WARNING_DAYS,
    };
  }

  private async view(a: AccountRecord): Promise<AccountView> {
    const [token, autobidEnabled] = await Promise.all([this.deps.repo.activeToken(this.deps.db, a.id), this.deps.repo.autobidEnabled(this.deps.db, a.id)]);
    return {
      id: a.id,
      label: a.label,
      freelancerUserId: a.freelancerUserId,
      status: a.status,
      executionMode: a.executionMode,
      bidAllowancePerMonth: a.bidAllowancePerMonth,
      allowanceResetDay: a.allowanceResetDay,
      pausedReason: a.pausedReason,
      showExcludedSkillsInSearch: a.showExcludedSkillsInSearch,
      autobidEnabled,
      token: token ? this.statusOf(token) : null,
      createdAt: a.createdAt.toISOString(),
    };
  }
}
