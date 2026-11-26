import { desc, eq, lt } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { pollRuns } from "./ingest.schema.js";

export interface PollRunInput {
  startedAt: Date;
  finishedAt: Date;
  outcome: "ok" | "idle" | "throttled" | "error";
  accountId: number | null;
  tokenSource: "system" | "account" | null;
  returned: number;
  newProjects: number;
  staleProjects: number;
  malformed: number;
  evaluations: number;
  wouldBid: number;
  pending: number;
  rateRemaining: number | null;
  errorCode: string | null;
  durationMs: number;
}

export class IngestRepository {
  async insertRun(exec: Executor, run: PollRunInput): Promise<void> {
    await exec.insert(pollRuns).values(run);
  }

  /** When the last poll that reached Freelancer started: projects posted after it appeared while we were watching. */
  async lastOkStartedAt(exec: Executor): Promise<Date | null> {
    const [row] = await exec.select({ at: pollRuns.startedAt }).from(pollRuns).where(eq(pollRuns.outcome, "ok")).orderBy(desc(pollRuns.startedAt)).limit(1);
    return row?.at ?? null;
  }

  async recent(exec: Executor, limit: number) {
    return exec.select().from(pollRuns).orderBy(desc(pollRuns.startedAt), desc(pollRuns.id)).limit(limit);
  }

  async deleteStartedBefore(exec: Executor, before: Date): Promise<number> {
    return (await exec.delete(pollRuns).where(lt(pollRuns.startedAt, before)).returning({ id: pollRuns.id })).length;
  }
}
