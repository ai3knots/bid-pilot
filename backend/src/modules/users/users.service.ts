import { withTransaction, type Db, type Tx } from "../../infra/db/client.js";
import { isUniqueViolation } from "../../infra/db/errors.js";
import { hashPassword } from "../../infra/crypto/password.js";
import { ConflictError, NotFoundError, ValidationError } from "../../shared/errors/appError.js";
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

  list(): Promise<UserRecord[]> {
    return this.repo.list(this.db);
  }

  /**
   * Creates a user. The password is hashed with Argon2id; the plaintext is never stored or returned. An administrator who
   * chooses a person's first password passes `mustChangePassword`, so the person has to replace it at once.
   */
  async create(input: { email: string; password: string; role: "admin" | "operator"; mustChangePassword?: boolean; createdBy?: number }): Promise<UserRecord> {
    assertPasswordPolicy(input.password);
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.repo.insert(this.db, {
        email: normalizeEmail(input.email),
        passwordHash,
        role: input.role,
        mustChangePassword: input.mustChangePassword,
        createdBy: input.createdBy,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A user with this email already exists");
      throw err;
    }
  }

  async setRole(userId: number, role: "admin" | "operator"): Promise<UserRecord> {
    return this.changeAdminState(userId, role !== "admin", (tx) => this.repo.setRole(tx, userId, role));
  }

  async setDisabled(userId: number, disabled: boolean): Promise<UserRecord> {
    return this.changeAdminState(userId, disabled, (tx) => this.repo.setDisabled(tx, userId, disabled));
  }

  /**
   * A change that could leave the system without an active administrator (demoting or disabling one). The administrators
   * are locked first, so two such changes made at the same moment cannot both pass the check.
   */
  private changeAdminState(userId: number, removesAdmin: boolean, apply: (tx: Tx) => Promise<void>): Promise<UserRecord> {
    return withTransaction(this.db, async (tx) => {
      const admins = await this.repo.lockActiveAdmins(tx);
      const user = await this.repo.findById(tx, userId);
      if (!user) throw new NotFoundError("User not found");
      if (removesAdmin && admins.length === 1 && admins[0] === userId) {
        throw new ConflictError("This is the last active administrator. Make another administrator first.", { code: "LAST_ADMIN" });
      }
      await apply(tx);
      const updated = await this.repo.findById(tx, userId);
      if (!updated) throw new NotFoundError("User not found");
      return updated;
    });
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

  /** Sets a password. `mustChange` is for a password someone else chose: the person is made to replace it. */
  async setPassword(userId: number, password: string, mustChange = false): Promise<void> {
    assertPasswordPolicy(password, "newPassword");
    await this.repo.setPasswordHash(this.db, userId, await hashPassword(password), mustChange);
  }
}
