import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import type { TokenVault } from "../../infra/crypto/tokenVault.js";
import { fetchStanding } from "../../infra/freelancer/accountApi.js";
import { FlnError, type FreelancerReader, type ReaderFactory } from "../../infra/freelancer/reader.js";
import type { Logger } from "../../infra/logging/logger.js";
import { ConflictError, NotFoundError, PreconditionFailedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import type { AccountPatch, AccountsRepository } from "./accounts.repository.js";
import { EXPIRY_WARNING_DAYS, OWNER_DISABLED_REASON, type AccountRecord, type AccountStanding, type AccountView, type AdminAccountView, type ProfileSkill, type ProfileSkillsSink, type TokenRecord, type TokenStatus } from "./accounts.types.js";

const DAY_MS = 86_400_000;

/** Freelancer answering 403 to an account's reads this many times in an hour means the account itself is refused (suspended). */
export const FORBIDDEN_TOLERATED = 2;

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
  /** Counts refusals per account and hour. Omitted in tests that do not need it; then a 403 is only passed on. */
  forbiddenCounter?: { hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> };
  tokenLifetimeDays: number;
  now?: () => Date;
}

/** How a person or admin can say when a token was made, so its expiry is counted from generation, not from entry. */
export interface TokenInput {
  token: string;
  label?: string | undefined;
  /** When the token was generated on Freelancer. Personal tokens last 30 days from then (Freelancer docs). Defaults to now. */
  generatedAt?: Date | undefined;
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
  async connect(userId: number, input: TokenInput, actorUserId: number = userId): Promise<AccountView> {
    const expiresAt = this.expiryFor(input.generatedAt);
    const self = await this.verifyToken(input.token);
    const existing = await this.deps.repo.findByFreelancerUserId(this.deps.db, self.id);
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("This Freelancer account is already connected");
      return this.replaceTokenInternal(actorUserId, existing, input.token, self, expiresAt);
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
        await this.storeToken(tx, created.id, input.token, expiresAt);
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
  async replaceToken(userId: number, accountId: number, token: string, generatedAt?: Date): Promise<AccountView> {
    const account = await this.requireOwned(userId, accountId);
    const expiresAt = this.expiryFor(generatedAt);
    const self = await this.verifyToken(token);
    if (self.id !== account.freelancerUserId) {
      throw new ValidationError([{ path: "token", message: "This token belongs to a different Freelancer account" }]);
    }
    return this.replaceTokenInternal(userId, account, token, self, expiresAt);
  }

  /**
   * When a personal token stops working. Freelancer's personal tokens last 30 days from the day they are generated (docs,
   * Authentication // Personal Access Tokens), not from the day they are pasted here, so a person who says when they made it
   * gets an exact date. Without that, the token is assumed to be new.
   */
  private expiryFor(generatedAt: Date | undefined): Date {
    const now = this.now();
    const base = generatedAt ?? now;
    if (base.getTime() > now.getTime() + 3_600_000) {
      throw new ValidationError([{ path: "tokenGeneratedAt", message: "The token cannot have been generated in the future" }]);
    }
    const expiresAt = new Date(Math.min(base.getTime(), now.getTime()) + this.deps.tokenLifetimeDays * DAY_MS);
    if (expiresAt.getTime() <= now.getTime()) {
      throw new ValidationError([{ path: "tokenGeneratedAt", message: `A token is valid for ${this.deps.tokenLifetimeDays} days, so one generated on that date no longer works. Generate a new one on Freelancer.` }]);
    }
    return expiresAt;
  }

  private async replaceTokenInternal(userId: number, account: AccountRecord, token: string, self: SelfResult, expiresAt: Date): Promise<AccountView> {
    const updated = await withTransaction(this.deps.db, async (tx) => {
      await this.deps.repo.revokeActiveTokens(tx, account.id);
      await this.storeToken(tx, account.id, token, expiresAt);
      // A fresh token ends a token-expired pause; other pauses (a restriction, the user's own) stay as they are.
      const patch: AccountPatch = account.status === "token_expired" ? { status: "active", pausedReason: null } : {};
      const row = await this.deps.repo.update(tx, account.id, patch);
      await this.deps.audit.record({ actorUserId: userId, accountId: account.id, action: "token.replaced", details: { kind: "personal" } }, tx);
      return row ?? account;
    });
    await this.deps.skills.applyProfileSkills(account.id, self.skills);
    return this.view(updated);
  }

  private async storeToken(tx: Parameters<AccountsRepository["insertToken"]>[0], accountId: number, token: string, expiresAt: Date): Promise<void> {
    const sealed = this.deps.vault.seal(token, accountId);
    await this.deps.repo.insertToken(tx, { accountId, ...sealed, kind: "personal", expiresAt });
  }

  /**
   * Proves the token works (`GET /users/0.1/self/`) and that it may manage bids (`GET /projects/0.1/bids/`, which Freelancer
   * documents as needing `fln:project_manage`, the same permission as creating a bid), so a token that cannot bid is refused
   * now, with the reason, and not at the first bid. The second call is only a permission check: any answer other than 403 is
   * let through, because an outage must not be mistaken for a missing permission.
   */
  private async verifyToken(token: string): Promise<SelfResult> {
    const reader = this.deps.readers(token);
    let self: SelfResult;
    try {
      const res = await reader.get<{ result?: { id?: unknown; jobs?: unknown } }>("/api/users/0.1/self/", { jobs: true });
      const result = res.body?.result;
      if (typeof result?.id !== "number") throw new UpstreamError("Freelancer returned an unexpected response");
      const jobs = Array.isArray(result.jobs) ? (result.jobs as { id?: unknown; name?: unknown }[]) : [];
      const skills = jobs
        .filter((j): j is { id: number; name: string } => typeof j.id === "number" && typeof j.name === "string")
        .map((j) => ({ id: j.id, name: j.name }));
      self = { id: result.id, skills };
    } catch (err) {
      if (err instanceof FlnError) {
        if (err.fatal) throw new ValidationError([{ path: "token", message: `Freelancer rejected this token (HTTP ${err.status ?? "?"})` }]);
        throw new UpstreamError("Could not reach Freelancer to verify the token", { status: err.status, retryable: err.retryable });
      }
      throw err;
    }
    try {
      await reader.get("/api/projects/0.1/bids/", { bidders: [self.id], limit: 1 });
    } catch (err) {
      if (err instanceof FlnError && err.status === 403) {
        throw new ValidationError([{ path: "token", message: "This token cannot manage bids. Generate it with permission to manage your projects and bids (fln:project_manage) and enter it again." }]);
      }
      if (err instanceof FlnError && err.status === 401) throw new ValidationError([{ path: "token", message: "Freelancer rejected this token (HTTP 401)" }]);
      this.deps.logger.warn({ status: err instanceof FlnError ? err.status : null }, "could not check the token's bid permission; connecting anyway");
    }
    return self;
  }

  // ---- what Freelancer says about the account ----------------------------------------------------------------

  /** The last standing Freelancer reported for the account, or null when it has never been read. */
  standingOf(accountId: number): Promise<AccountStanding | null> {
    return this.deps.repo.getStanding(this.deps.db, accountId);
  }

  /**
   * Reads the account's standing from Freelancer (bids left, plan bid limit, limited, sanctions) and stores it. An account
   * Freelancer reports as limited is restricted at once, so nothing bids from it; sanctions are only recorded and logged,
   * because what a sanction entry means is not documented. Returns null when the account cannot be read right now.
   */
  async syncStanding(accountId: number): Promise<AccountStanding | null> {
    const account = await this.deps.repo.findById(this.deps.db, accountId);
    if (!account) return null;
    const reader = await this.readerFor(accountId);
    const found = await fetchStanding(reader);
    const previous = await this.deps.repo.getStanding(this.deps.db, accountId);
    const row: AccountStanding = { accountId, bidsRemaining: found.bidsRemaining, bidLimit: found.bidLimit, membership: found.membership, limitedAccount: found.limited, sanctions: found.sanctions, syncedAt: this.now() };
    await this.deps.repo.upsertStanding(this.deps.db, row);
    if (found.limited === true && account.status === "active") await this.restrict(accountId, "Freelancer reports this account as limited");
    if ((found.sanctions ?? 0) > 0 && (previous?.sanctions ?? 0) === 0) {
      await this.deps.audit.record({ accountId, action: "account.sanctions_reported", details: { sanctions: found.sanctions } });
      this.deps.logger.warn({ accountId, sanctions: found.sanctions }, "Freelancer lists sanctions for this account");
    }
    return row;
  }

  /** Reads the standing of every account that can bid right now. One account failing does not stop the others. */
  async syncAllStandings(): Promise<{ accounts: number; failed: number }> {
    const total = { accounts: 0, failed: 0 };
    for (const account of await this.listActive()) {
      total.accounts++;
      try {
        await this.syncStanding(account.id);
      } catch (err) {
        total.failed++;
        this.deps.logger.warn({ accountId: account.id, err: { message: (err as Error).message } }, "could not read the account's standing from Freelancer");
      }
    }
    return total;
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
          if (err instanceof FlnError && err.status === 403) await this.noteForbidden(accountId).catch(() => undefined); // never hide the original error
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

  /**
   * Freelancer answers 403 to an account's read calls when the account is suspended or no longer exists (docs: "Your account is
   * suspended", "User account does not exist"). One refusal can be a fluke; a repeat within the hour restricts the account, so
   * the imports and polls that would fail for ever stop, and the person is told why.
   */
  private async noteForbidden(accountId: number): Promise<void> {
    if (!this.deps.forbiddenCounter) return;
    const seen = await this.deps.forbiddenCounter.hit("fln-forbidden", String(accountId), FORBIDDEN_TOLERATED, 3600);
    if (seen.allowed) return;
    const account = await this.deps.repo.findById(this.deps.db, accountId);
    if (account?.status === "active") await this.restrict(accountId, "Freelancer refused this account's requests repeatedly (HTTP 403); the account may be suspended");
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
