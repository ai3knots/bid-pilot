import { dummyHash, verifyPassword } from "../../infra/crypto/password.js";
import { RateLimitedError, UnauthenticatedError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import { assertPasswordPolicy, normalizeEmail, toPublicUser, type PublicUser, type UsersService } from "../users/index.js";
import type { AttemptLimiterPort, SessionPort } from "./auth.types.js";

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 30;

export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionPort,
    private readonly limiter: AttemptLimiterPort,
    private readonly audit: AuditService,
  ) {}

  /**
   * Password login. The same answer and the same work happen for an unknown email, a disabled user and a wrong
   * password, so none of them can be told apart. Attempts are limited per email and per IP; a success forgives the email.
   */
  async login(email: string, password: string, ip: string): Promise<{ sessionId: string; user: PublicUser }> {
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
    const sessionId = await this.sessions.create(user.id);
    await this.audit.record({ actorUserId: user.id, action: "auth.login", details: {} });
    return { sessionId, user: toPublicUser(user) };
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessions.destroy(sessionId);
  }

  /** Resolves a session cookie to its user, extending the session. Null when the session is unknown, expired or the user is disabled. */
  async authenticate(sessionId: string): Promise<{ userId: number } | null> {
    const session = await this.sessions.touch(sessionId);
    if (!session) return null;
    const user = await this.users.findById(session.userId);
    if (!user || user.disabledAt !== null) {
      await this.sessions.destroy(sessionId);
      return null;
    }
    return { userId: user.id };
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
}
