import { dummyHash, verifyPassword } from "../../infra/crypto/password.js";
import type { SealedToken } from "../../infra/crypto/tokenVault.js";
import { ConflictError, PreconditionFailedError, RateLimitedError, UnauthenticatedError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import { assertPasswordPolicy, normalizeEmail, toPublicUser, type PublicUser, type UserRecord, type UsersService } from "../users/index.js";
import { generateRecoveryCodes, generateSecret, hashRecoveryCode, otpauthUri, verifyTotp } from "./auth.totp.js";
import type { AttemptLimiterPort, ChallengePort, SecretVaultPort, SessionPort } from "./auth.types.js";

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 30;
/** Wrong codes allowed per person in a window, across every sign-in challenge and every setting change. */
const MAX_CODE_ATTEMPTS = 10;

export interface AuthOptions {
  /** How long a session lasts without use when "remember me" is ticked. */
  rememberTtlSeconds: number;
}

/** What AuthService needs for two-factor sign-in. */
export interface TwoFactorDeps {
  challenges: ChallengePort;
  vault: SecretVaultPort;
  /** Epoch milliseconds; replaced in tests so a code can be checked at a chosen moment. */
  now?: () => number;
}

/** A finished sign-in: the session to put in the cookie, and who it is for. */
export interface SignedIn {
  sessionId: string;
  user: PublicUser;
  rememberMe: boolean;
}

/** Either a session, or a half-finished sign-in waiting for a code from the authenticator app. */
export type LoginResult = ({ twoFactorRequired: false } & SignedIn) | { twoFactorRequired: true; challengeId: string };

/** A code from the authenticator app, or one of the recovery codes. */
export interface SecondFactor {
  code?: string | undefined;
  recoveryCode?: string | undefined;
}

export class AuthService {
  private readonly now: () => number;

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionPort,
    private readonly limiter: AttemptLimiterPort,
    private readonly audit: AuditService,
    private readonly options: AuthOptions,
    private readonly twoFactor: TwoFactorDeps,
  ) {
    this.now = twoFactor.now ?? (() => Date.now());
  }

  /**
   * Password login. The same answer and the same work happen for an unknown email, a disabled user and a wrong
   * password, so none of them can be told apart. Attempts are limited per email and per IP; a success forgives the email.
   * A person with two-factor sign-in on gets a challenge instead of a session, and finishes with `verifyTwoFactor`.
   */
  async login(email: string, password: string, ip: string, rememberMe = false): Promise<LoginResult> {
    const normalized = normalizeEmail(email);
    const [byIp, byEmail] = await Promise.all([
      this.limiter.hit("login-ip", ip, MAX_PER_IP, WINDOW_SECONDS),
      this.limiter.hit("login-email", normalized, MAX_PER_EMAIL, WINDOW_SECONDS),
    ]);
    if (!byIp.allowed || !byEmail.allowed) {
      await this.audit.record({ action: "auth.login_throttled", details: { scope: byIp.allowed ? "email" : "ip" } });
      throw new RateLimitedError("Too many login attempts. Try again later.", Math.max(byIp.retryAfterSeconds, byEmail.retryAfterSeconds));
    }

    const user = await this.users.findByEmail(normalized);
    const usable = user !== null && user.disabledAt === null;
    const ok = await verifyPassword(usable ? user.passwordHash : await dummyHash(), password);
    if (!usable || !ok) {
      await this.audit.record({ action: "auth.login_failed", details: {} });
      throw new UnauthenticatedError("Invalid email or password");
    }

    await this.limiter.reset("login-email", normalized);
    if (user.totpEnabledAt !== null) return { twoFactorRequired: true, challengeId: await this.twoFactor.challenges.create({ userId: user.id, rememberMe }) };
    return { twoFactorRequired: false, ...(await this.startSession(user, rememberMe, {})) };
  }

  /**
   * The second step of a sign-in with two-factor on. The challenge works once and dies after a few wrong codes. A code is
   * accepted once only (a replayed one is refused), and so is each recovery code. Every refusal looks the same.
   */
  async verifyTwoFactor(challengeId: string, second: SecondFactor, ip: string): Promise<SignedIn> {
    const byIp = await this.limiter.hit("login-ip", ip, MAX_PER_IP, WINDOW_SECONDS);
    if (!byIp.allowed) throw new RateLimitedError("Too many attempts. Try again later.", byIp.retryAfterSeconds);

    const challenge = await this.twoFactor.challenges.peek(challengeId);
    if (!challenge) throw new UnauthenticatedError("This sign-in has expired. Start again with your password.");
    const throttle = await this.limiter.hit("2fa-user", String(challenge.userId), MAX_CODE_ATTEMPTS, WINDOW_SECONDS);
    if (!throttle.allowed) throw new RateLimitedError("Too many attempts. Try again later.", throttle.retryAfterSeconds);

    const user = await this.users.findById(challenge.userId);
    const used = user && user.disabledAt === null && user.totpEnabledAt !== null ? await this.checkSecondFactor(user, second) : null;
    if (!user || !used) {
      await this.twoFactor.challenges.recordFailure(challengeId);
      await this.audit.record({ actorUserId: challenge.userId, action: "auth.2fa_failed", details: {} });
      throw new UnauthenticatedError("That code is not valid. Check it and try again.");
    }
    if (!(await this.twoFactor.challenges.consume(challengeId))) throw new UnauthenticatedError("This sign-in has expired. Start again with your password.");

    await this.limiter.reset("2fa-user", String(user.id));
    if (used === "recovery") await this.audit.record({ actorUserId: user.id, action: "auth.recovery_code_used", details: { remaining: Math.max(0, user.recoveryCodesHash.length - 1) } });
    return this.startSession(user, challenge.rememberMe, { secondFactor: used });
  }

  async logout(sessionId: string): Promise<void> {
    // Who is logging out is known only from the session, so it is read before the session is destroyed.
    const session = await this.sessions.touch(sessionId);
    await this.sessions.destroy(sessionId);
    if (session) await this.audit.record({ actorUserId: session.userId, action: "auth.logout", details: {} });
  }

  /** Resolves a session cookie to its user, extending the session. Null when the session is unknown, expired or the user is disabled. */
  async authenticate(sessionId: string): Promise<{ userId: number; mustChangePassword: boolean } | null> {
    const session = await this.sessions.touch(sessionId);
    if (!session) return null;
    const user = await this.users.findById(session.userId);
    if (!user || user.disabledAt !== null) {
      await this.sessions.destroy(sessionId);
      return null;
    }
    return { userId: user.id, mustChangePassword: user.mustChangePassword };
  }

  /** Signs a person out everywhere (an administrator disabled them, or reset their password). Returns how many sessions ended. */
  revokeSessions(userId: number): Promise<number> {
    return this.sessions.destroyAllForUser(userId);
  }

  async me(userId: number): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthenticatedError();
    return toPublicUser(user);
  }

  /** Changes the password (PRD FR-160): the old password is required, and every other session is signed out. */
  async changePassword(userId: number, currentSessionId: string, oldPassword: string, newPassword: string): Promise<void> {
    assertPasswordPolicy(newPassword, "newPassword");
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthenticatedError();
    const throttle = await this.limiter.hit("change-password", String(userId), MAX_PER_EMAIL, WINDOW_SECONDS);
    if (!throttle.allowed) throw new RateLimitedError("Too many attempts. Try again later.", throttle.retryAfterSeconds);
    if (!(await verifyPassword(user.passwordHash, oldPassword))) throw new UnauthenticatedError("The current password is incorrect");
    await this.users.setPassword(userId, newPassword);
    await this.limiter.reset("change-password", String(userId));
    const revoked = await this.sessions.destroyAllForUser(userId, currentSessionId);
    await this.audit.record({ actorUserId: userId, action: "auth.password_changed", details: { otherSessionsRevoked: revoked } });
  }

  // ---- two-factor setup ----------------------------------------------------------------------------------------

  /**
   * Step one of turning two-factor on: makes a secret and returns it with the address for the QR code. The secret is stored
   * (encrypted) but sign-in does not ask for a code until `enableTwoFactor` has seen one work. It is shown only now.
   */
  async setupTwoFactor(userId: number): Promise<{ secret: string; otpauthUri: string }> {
    const user = await this.requireUser(userId);
    if (user.totpEnabledAt !== null) throw new ConflictError("Two-factor sign-in is already on. Turn it off first to set it up again.");
    const secret = generateSecret();
    await this.users.setPendingTotp(userId, JSON.stringify(this.twoFactor.vault.sealIn(secret, this.context(userId))));
    return { secret, otpauthUri: otpauthUri(user.email, secret) };
  }

  /**
   * Step two: the person types the code their app shows, which proves the app has the secret. Then it is on, and eight
   * recovery codes are made (shown once; only their hashes are kept). Other sessions are signed out.
   */
  async enableTwoFactor(userId: number, currentSessionId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const user = await this.requireUser(userId);
    if (user.totpEnabledAt !== null) throw new ConflictError("Two-factor sign-in is already on.");
    if (!user.totpSecret) throw new PreconditionFailedError("Start the setup first to get a secret for your authenticator app.", { code: "SETUP_NOT_STARTED" });
    await this.throttleCodes(userId);
    const step = verifyTotp(this.openSecret(user), code, this.now(), null);
    if (step === null) throw new UnauthenticatedError("That code is not valid. Check it and try again.");
    const recoveryCodes = generateRecoveryCodes();
    if (!(await this.users.enableTotp(userId, step, recoveryCodes.map(hashRecoveryCode)))) throw new ConflictError("Two-factor sign-in was already turned on.");
    await this.limiter.reset("2fa-user", String(userId));
    const revoked = await this.sessions.destroyAllForUser(userId, currentSessionId);
    await this.audit.record({ actorUserId: userId, action: "auth.2fa_enabled", details: { otherSessionsRevoked: revoked } });
    return { recoveryCodes };
  }

  /** Turning it off takes the password and a code (or a recovery code), so a stolen session alone cannot remove it. */
  async disableTwoFactor(userId: number, currentSessionId: string, password: string, second: SecondFactor): Promise<void> {
    const user = await this.requireUser(userId);
    if (user.totpEnabledAt === null) throw new PreconditionFailedError("Two-factor sign-in is not on.", { code: "NOT_ENABLED" });
    await this.throttleCodes(userId);
    if (!(await verifyPassword(user.passwordHash, password))) throw new UnauthenticatedError("The password is incorrect");
    if (!(await this.checkSecondFactor(user, second))) throw new UnauthenticatedError("That code is not valid. Check it and try again.");
    await this.users.clearTotp(userId);
    await this.limiter.reset("2fa-user", String(userId));
    const revoked = await this.sessions.destroyAllForUser(userId, currentSessionId);
    await this.audit.record({ actorUserId: userId, action: "auth.2fa_disabled", details: { otherSessionsRevoked: revoked } });
  }

  // ---- internals -----------------------------------------------------------------------------------------------

  private async startSession(user: UserRecord, rememberMe: boolean, details: Record<string, unknown>): Promise<SignedIn> {
    const sessionId = await this.sessions.create(user.id, rememberMe ? this.options.rememberTtlSeconds : undefined);
    await this.audit.record({ actorUserId: user.id, action: "auth.login", details: { ...(rememberMe ? { rememberMe: true } : {}), ...details } });
    return { sessionId, user: toPublicUser(user), rememberMe };
  }

  /** Which second factor was good, or null. A code counts once; a recovery code counts once. */
  private async checkSecondFactor(user: UserRecord, second: SecondFactor): Promise<"totp" | "recovery" | null> {
    if (second.code !== undefined) {
      if (!user.totpSecret) return null;
      const step = verifyTotp(this.openSecret(user), second.code, this.now(), user.totpLastStep);
      // Recorded in one statement: of two requests carrying the same code, one succeeds.
      return step !== null && (await this.users.advanceTotpStep(user.id, step)) ? "totp" : null;
    }
    if (second.recoveryCode !== undefined) return (await this.users.consumeRecoveryCode(user.id, hashRecoveryCode(second.recoveryCode))) ? "recovery" : null;
    return null;
  }

  private async throttleCodes(userId: number): Promise<void> {
    const throttle = await this.limiter.hit("2fa-user", String(userId), MAX_CODE_ATTEMPTS, WINDOW_SECONDS);
    if (!throttle.allowed) throw new RateLimitedError("Too many attempts. Try again later.", throttle.retryAfterSeconds);
  }

  private async requireUser(userId: number): Promise<UserRecord> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthenticatedError();
    return user;
  }

  private context(userId: number): string {
    return `totp:user:${userId}`;
  }

  private openSecret(user: UserRecord): string {
    return this.twoFactor.vault.openIn(JSON.parse(user.totpSecret ?? "{}") as SealedToken, this.context(user.id));
  }
}
