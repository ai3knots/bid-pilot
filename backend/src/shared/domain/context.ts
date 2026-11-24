import { AsyncLocalStorage } from "node:async_hooks";

/** Correlation fields attached to every log line written inside a request or job. */
export type LogContext = Record<string, string | number>;

const storage = new AsyncLocalStorage<LogContext>();

export function runWithContext<T>(context: LogContext, fn: () => T): T {
  return storage.run({ ...context }, fn);
}

/** Adds fields (accountId, projectId, jobId, ...) to the current context, if there is one. */
export function bindContext(extra: LogContext): void {
  const current = storage.getStore();
  if (current) Object.assign(current, extra);
}

export function getContext(): LogContext | undefined {
  return storage.getStore();
}
