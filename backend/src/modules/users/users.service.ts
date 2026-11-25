import type { Db } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import { hashPassword } from "../../infra/crypto/password.js";
import { ConflictError, ValidationError } from "../../shared/errors/appError.js";
import type { UsersRepository } from "./users.repository.js";
import type { UserRecord } from "./users.types.js";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

/** Throws ValidationError describing the rule broken, never echoing the password. */
export function assertPasswordPolicy(password: string, field = "password"): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ValidationError([{ path: field, message: `must be at least ${MIN_PASSWORD_LENGTH} characters` }]);
  if (password.length > MAX_PASSWORD_LENGTH) throw new ValidationError([{ path: field, message: `must be at most ${MAX_PASSWORD_LENGTH} characters` }]);
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export class UsersService {
  constructor(
    private readonly db: Db,
    private readonly repo: UsersRepository,
  ) {}

  findByEmail(email: string): Promise<UserRecord | null> {
    return this.repo.findByEmail(this.db, normalizeEmail(email));
  }

  findById(id: number): Promise<UserRecord | null> {
    return this.repo.findById(this.db, id);
  }

  /** Creates a user. The password is hashed with Argon2id; the plaintext is never stored or returned. */
  async create(input: { email: string; password: string; role: "admin" | "operator" }): Promise<UserRecord> {
    assertPasswordPolicy(input.password);
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.repo.insert(this.db, { email: normalizeEmail(input.email), passwordHash, role: input.role });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A user with this email already exists");
      throw err;
    }
  }

  // ---- two-factor sign-in (the rules are in the auth module; this is only the storage) -------------------------------

  setPendingTotp(userId: number, sealedSecret: string): Promise<void> {
    return this.repo.setPendingTotp(this.db, userId, sealedSecret);
  }
  enableTotp(userId: number, lastStep: number, recoveryCodesHash: string[]): Promise<boolean> {
    return this.repo.enableTotp(this.db, userId, lastStep, recoveryCodesHash);
  }
  advanceTotpStep(userId: number, step: number): Promise<boolean> {
    return this.repo.advanceTotpStep(this.db, userId, step);
  }
  consumeRecoveryCode(userId: number, hash: string): Promise<boolean> {
    return this.repo.consumeRecoveryCode(this.db, userId, hash);
  }
  clearTotp(userId: number): Promise<void> {
    return this.repo.clearTotp(this.db, userId);
  }

  async setPassword(userId: number, password: string): Promise<void> {
    assertPasswordPolicy(password, "newPassword");
    await this.repo.setPasswordHash(this.db, userId, await hashPassword(password));
  }
}
