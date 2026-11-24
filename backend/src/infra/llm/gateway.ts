// The one door to a language model. Everything else in BidPilot talks to this port, so the provider and model are a
// configuration choice (PRD FR-050, Technical Architecture ADR-07), and tests use a scripted fake.

export interface LlmRequest {
  /** Instructions that must hold whatever the user text says. */
  system: string;
  /** The task, including text written by strangers (a project description). */
  user: string;
  maxOutputTokens: number;
}

export interface LlmUsage {
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface LlmResult {
  text: string;
  usage: LlmUsage;
}

export interface LlmGateway {
  readonly provider: string;
  generate(request: LlmRequest): Promise<LlmResult>;
}

/**
 * A failed model call. `retryable` says whether trying again could help (a timeout, a 429, a 5xx); a bad key or an
 * unknown model will not fix itself, so those are `fatal` and should be fixed by whoever owns the configuration.
 * Messages carry the status and the provider's error type only: never the key, the prompt or the response body.
 */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly options: { status?: number | null; retryable?: boolean; fatal?: boolean } = {},
  ) {
    super(message);
    this.name = "LlmError";
  }
  get retryable(): boolean {
    return this.options.retryable ?? false;
  }
  get fatal(): boolean {
    return this.options.fatal ?? false;
  }
  get status(): number | null {
    return this.options.status ?? null;
  }
}

/** What a gateway is built from. The key is kept only in a private field of the adapter, so it cannot leak by printing the object. */
export interface GatewayOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The non-secret part of the options that the HTTP helper needs. */
export interface Transport {
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export const transportOf = (o: GatewayOptions): Transport => ({ timeoutMs: o.timeoutMs, ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) });

/** Shared by the adapters: POST JSON with a timeout and turn every outcome into either a parsed body or an LlmError. */
export async function postJson(url: string, headers: Record<string, string>, body: unknown, o: Transport): Promise<unknown> {
  const doFetch = o.fetchImpl ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs) });
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string } };
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    throw new LlmError(timedOut ? `the model did not answer within ${Math.round(o.timeoutMs / 1000)}s` : `network error (${err.cause?.code ?? err.name ?? "unknown"})`, { retryable: true });
  }
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    /* a non-JSON body */
  }
  if (!res.ok) {
    const errorType = (parsed as { error?: { type?: unknown; code?: unknown } } | null)?.error;
    const kind = typeof errorType?.type === "string" ? errorType.type : typeof errorType?.code === "string" ? errorType.code : null;
    throw new LlmError(`the model provider answered HTTP ${res.status}${kind ? ` (${kind})` : ""}`, {
      status: res.status,
      retryable: res.status === 429 || res.status >= 500,
      fatal: res.status === 401 || res.status === 403 || res.status === 404,
    });
  }
  return parsed;
}
