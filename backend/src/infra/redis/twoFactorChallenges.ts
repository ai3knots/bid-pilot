import { createHash, randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

export interface TwoFactorChallenge {
  userId: number;
  /** Whether the person ticked "remember me" at the password step, so the session made after the code lasts that long. */
  rememberMe: boolean;
}

/**
 * The half-finished sign-in between a correct password and a correct code. The password step hands the browser a random
 * id; Redis keeps only its SHA-256, for five minutes. A challenge works once (`consume` reads and deletes in one step), and
 * after a few wrong codes it is destroyed, so a stolen id cannot be used to guess codes.
 */
export class TwoFactorChallenges {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds = 300,
    private readonly maxFailures = 5,
    private readonly prefix = "bp:2fa:",
  ) {}

  async create(challenge: TwoFactorChallenge): Promise<string> {
    const id = randomBytes(32).toString("base64url");
    await this.redis.set(this.key(id), JSON.stringify(challenge), "EX", this.ttlSeconds);
    return id;
  }

  async peek(id: string): Promise<TwoFactorChallenge | null> {
    if (!this.valid(id)) return null;
    return parse(await this.redis.get(this.key(id)));
  }

  /** Reads the challenge and removes it in one step: of two requests with the same id, only one gets it. */
  async consume(id: string): Promise<TwoFactorChallenge | null> {
    if (!this.valid(id)) return null;
    return parse(await this.redis.getdel(this.key(id)));
  }

  /** Counts a wrong code. At the limit the challenge is destroyed. Returns how many wrong codes there have been. */
  async recordFailure(id: string): Promise<number> {
    if (!this.valid(id)) return this.maxFailures;
    const failures = await this.redis.incr(`${this.key(id)}:fails`);
    await this.redis.expire(`${this.key(id)}:fails`, this.ttlSeconds);
    if (failures >= this.maxFailures) await this.redis.del(this.key(id));
    return failures;
  }

  private valid(id: string): boolean {
    return /^[A-Za-z0-9_-]{43}$/.test(id);
  }
  private key(id: string): string {
    return `${this.prefix}${createHash("sha256").update(id).digest("hex")}`;
  }
}

function parse(raw: string | null): TwoFactorChallenge | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TwoFactorChallenge;
  } catch {
    return null;
  }
}
