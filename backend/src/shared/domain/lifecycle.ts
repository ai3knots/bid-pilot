/** Shared process state. `draining` flips to true on the first SIGTERM/SIGINT so readiness fails fast. */
export interface Lifecycle {
  draining: boolean;
}

export function createLifecycle(): Lifecycle {
  return { draining: false };
}
