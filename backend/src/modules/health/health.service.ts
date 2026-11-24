import type { Lifecycle } from "../../shared/domain/lifecycle.js";

/** A dependency check. The container supplies PostgreSQL and Redis probes; this module knows neither. */
export interface ReadinessProbe {
  name: string;
  check(): Promise<void>;
}

export type CheckState = "ok" | "fail" | "draining";

export interface ReadinessReport {
  ready: boolean;
  checks: Record<string, CheckState>;
}

export class HealthService {
  constructor(
    private readonly probes: readonly ReadinessProbe[],
    private readonly lifecycle: Lifecycle,
    private readonly timeoutMs = 1_000,
  ) {}

  /** Liveness: the process answers. Deliberately checks no dependency, so a database outage does not restart the API. */
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  /** Readiness: not draining, and every dependency answers within the timeout. */
  async ready(): Promise<ReadinessReport> {
    if (this.lifecycle.draining) {
      return { ready: false, checks: Object.fromEntries(this.probes.map((p) => [p.name, "draining" as const])) };
    }
    const results = await Promise.all(
      this.probes.map(async (probe): Promise<[string, CheckState]> => {
        try {
          await withTimeout(probe.check(), this.timeoutMs);
          return [probe.name, "ok"];
        } catch {
          return [probe.name, "fail"];
        }
      }),
    );
    return { ready: results.every(([, s]) => s === "ok"), checks: Object.fromEntries(results) };
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("probe timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
