import { DelayedError, Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Logger } from "../logging/logger.js";

export interface BidJobData {
  accountId: number;
  projectId: number;
  evaluationId: number;
}

/** What the processor tells the queue: finished, or run this job again after a delay (lock busy, spacing, a retry). */
export type JobResult = { done: true } | { delayMs: number };

export interface BidQueuePort {
  /** Adds the job for a project, to run after `delayMs`. Adding the same project for the same account twice is a no-op. */
  enqueue(data: BidJobData, delayMs: number): Promise<void>;
}

const QUEUE = "bid";

/** One job per (account, project). The id is how duplicates are refused, so a redelivery never means two bids. */
export const bidJobId = (d: { accountId: number; projectId: number }): string => `bid-${d.accountId}-${d.projectId}`;

/**
 * Delayed bid jobs (the PRD's bid delay) on BullMQ. The queue is not the system of record: PostgreSQL is, and the
 * reconciler re-creates any job Redis loses. `connection` must be created with `maxRetriesPerRequest: null`.
 */
export class BidQueue implements BidQueuePort {
  private readonly queue: Queue<BidJobData>;

  constructor(
    private readonly connection: Redis,
    private readonly prefix = "bp",
  ) {
    this.queue = new Queue<BidJobData>(QUEUE, { connection, prefix });
  }

  async enqueue(data: BidJobData, delayMs: number): Promise<void> {
    await this.queue.add("bid", data, {
      jobId: bidJobId(data),
      delay: Math.max(0, Math.round(delayMs)),
      attempts: 1, // retries are decided by the orchestrator (it knows the failure), never by blind redelivery
      removeOnComplete: true,
      removeOnFail: true, // a failed id must not block re-adding it; the failure is logged
    });
  }

  /** Starts consuming jobs. The processor's `{ delayMs }` result re-schedules the same job. */
  startWorker(process: (data: BidJobData) => Promise<JobResult>, logger: Logger, concurrency = 4): { close(): Promise<void> } {
    const worker = new Worker<BidJobData>(
      QUEUE,
      async (job, token) => {
        const result = await process(job.data);
        if ("delayMs" in result) {
          await job.moveToDelayed(Date.now() + Math.max(1, result.delayMs), token);
          throw new DelayedError();
        }
      },
      { connection: this.connection, prefix: this.prefix, concurrency },
    );
    worker.on("failed", (job, err) => logger.error({ err: { message: err.message }, accountId: job?.data.accountId, projectId: job?.data.projectId }, "bid job failed"));
    worker.on("error", (err) => logger.warn({ err: { message: err.message } }, "bid worker error"));
    return { close: () => worker.close() };
  }

  /** Jobs waiting or delayed, for health checks and tests. */
  async depth(): Promise<{ waiting: number; delayed: number; active: number }> {
    const c = await this.queue.getJobCounts("waiting", "delayed", "active");
    return { waiting: c["waiting"] ?? 0, delayed: c["delayed"] ?? 0, active: c["active"] ?? 0 };
  }

  /** Removes every job. For tests and for rebuilding the queue from PostgreSQL (the reconciler re-creates what is due). */
  async clear(): Promise<void> {
    await this.queue.obliterate({ force: true });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
