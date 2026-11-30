import { setTimeout as sleep } from "node:timers/promises";
import { FlnError } from "../../infra/freelancer/reader.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import type { Logger } from "../../infra/logging/logger.js";
import type { IngestService } from "./ingest.service.js";
import type { IngestSettings } from "./ingest.types.js";

/** The slice of LeaderLock the runner needs; lets tests substitute a fake. */
export interface Lease {
  acquireOrRenew(): Promise<boolean>;
  release(): Promise<void>;
}

const MAX_BACKOFF_MS = 120_000;
const HOUSEKEEPING_EVERY_MS = 3_600_000;

/** A rejected token waits at least this long before the second try, and doubles from there up to the cap below. */
const FATAL_BACKOFF_START_MS = 30_000;
const FATAL_BACKOFF_MAX_MS = 600_000;

/**
 * How long to wait after a failure. A local budget error says exactly when a slot frees up. Freelancer's own 429 means
 * we are over a window we cannot see, so wait at least a minute (the window length). Other failures back off
 * exponentially from the poll interval. A fatal error (a token Freelancer rejects, an account it refuses) will not fix itself by
 * hurrying, so it backs off exponentially too, from 30 seconds to 10 minutes, instead of knocking every 30 seconds for ever;
 * the admin page already shows the rejected token.
 */
export function backoffMs(err: unknown, failures: number, intervalMs: number): number {
  if (err instanceof LocalRateLimitError) return Math.min(Math.max(err.retryAfterMs, 5_000), MAX_BACKOFF_MS);
  if (err instanceof FlnError) {
    if (err.status === 429) return Math.max(60_000, intervalMs);
    if (err.fatal) return Math.min(FATAL_BACKOFF_START_MS * 2 ** Math.max(0, Math.min(failures - 1, 6)), FATAL_BACKOFF_MAX_MS);
  }
  return Math.min(intervalMs * 2 ** Math.min(failures, 6), MAX_BACKOFF_MS);
}

export class IngestRunner {
  constructor(
    private readonly service: IngestService,
    private readonly lease: Lease,
    private readonly settings: IngestSettings,
    private readonly logger: Logger,
    private readonly wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) => sleep(ms, undefined, { signal }).catch(() => undefined),
  ) {}

  /**
   * Polls until aborted. Only the process holding the lease polls; the others wait as standbys and take over if it
   * stops renewing. The lease is released on the way out so a standby does not wait for it to expire.
   */
  async run(signal: AbortSignal): Promise<void> {
    const intervalMs = this.settings.pollIntervalSeconds * 1000;
    let failures = 0;
    let polls = 0;
    let lastHousekeeping = 0;
    let wasLeader = false;

    try {
      while (!signal.aborted) {
        let waitMs = intervalMs;
        if (!(await this.lease.acquireOrRenew())) {
          if (wasLeader) this.logger.warn("lost the poller lease; standing by");
          wasLeader = false;
        } else {
          if (!wasLeader) this.logger.info("this process holds the poller lease");
          wasLeader = true;
          try {
            if (Date.now() - lastHousekeeping > HOUSEKEEPING_EVERY_MS) {
              await this.service.housekeeping();
              lastHousekeeping = Date.now();
            }
            const summary = await this.service.pollOnce();
            failures = 0;
            polls++;
            // Quiet when nothing happened: the first poll, any poll with news, and every 20th as a heartbeat.
            if (polls === 1 || summary.newProjects > 0 || polls % 20 === 0) {
              this.logger.info({ ...summary, poll: polls }, "poll complete");
            }
            // `RateLimit-Remaining` is the tightest window of every call in this poll (the per-minute one, or the hourly one once
            // it is tighter); slow right down if it is nearly used up.
            if (summary.rateRemaining !== null && summary.rateRemaining < 20) {
              waitMs = intervalMs * 4;
              this.logger.warn({ rateRemaining: summary.rateRemaining }, "Freelancer's rate window is nearly used up; slowing down");
            }
          } catch (err) {
            failures++;
            waitMs = backoffMs(err, failures, intervalMs);
            this.logger.warn({ err: err instanceof FlnError ? { message: err.message, status: err.status, code: err.errorCode } : err, failures, retryInMs: waitMs }, "poll failed");
          }
        }
        await this.wait(waitMs, signal);
      }
    } finally {
      if (wasLeader) await this.lease.release().catch(() => undefined);
    }
  }
}
