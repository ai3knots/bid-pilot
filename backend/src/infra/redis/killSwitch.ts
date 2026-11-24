import type { Redis } from "ioredis";

export interface KillSwitchStatus {
  active: boolean;
  scope: "global" | "account" | null;
  reason: string | null;
  at: string | null;
}

/**
 * Emergency stop for automated bidding, global or per account. It lives in Redis and is read live (never cached) at
 * the start of every bid job and again just before sending, so it takes effect within a job, not within a cache
 * lifetime. Setting and clearing it is audited by the caller.
 */
export class KillSwitch {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bp:kill:",
  ) {}

  async activate(scope: { accountId?: number }, reason: string): Promise<void> {
    await this.redis.set(this.key(scope.accountId), JSON.stringify({ reason: reason.slice(0, 200), at: new Date().toISOString() }));
  }

  async clear(scope: { accountId?: number }): Promise<void> {
    await this.redis.del(this.key(scope.accountId));
  }

  /** Whether bidding is blocked for this account: by the global switch or its own. The global switch is reported first. */
  async status(accountId: number): Promise<KillSwitchStatus> {
    const [global, account] = await this.redis.mget(this.key(), this.key(accountId));
    const hit = global ? { scope: "global" as const, raw: global } : account ? { scope: "account" as const, raw: account } : null;
    if (!hit) return { active: false, scope: null, reason: null, at: null };
    const parsed = safeParse(hit.raw);
    return { active: true, scope: hit.scope, reason: parsed.reason, at: parsed.at };
  }

  /** What is switched on, for the admin screen. */
  async overview(): Promise<{ global: KillSwitchStatus; accountIds: number[] }> {
    const globalRaw = await this.redis.get(this.key());
    const keys = await this.redis.keys(`${this.prefix}account:*`);
    return {
      global: globalRaw ? { active: true, scope: "global", ...safeParse(globalRaw) } : { active: false, scope: null, reason: null, at: null },
      accountIds: keys.map((k) => Number(k.slice(`${this.prefix}account:`.length))).filter(Number.isInteger),
    };
  }

  private key(accountId?: number): string {
    return accountId === undefined ? `${this.prefix}global` : `${this.prefix}account:${accountId}`;
  }
}

function safeParse(raw: string): { reason: string | null; at: string | null } {
  try {
    const v = JSON.parse(raw) as { reason?: string; at?: string };
    return { reason: v.reason ?? null, at: v.at ?? null };
  } catch {
    return { reason: null, at: null };
  }
}
