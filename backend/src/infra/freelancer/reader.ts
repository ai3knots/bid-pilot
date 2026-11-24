// Read-only Freelancer API client, ported from backend/ingestor/src/flnClient.mjs.
// The token lives in a private field: it cannot leak through console.log(client), JSON.stringify(client) or error
// messages (messages are built only from the HTTP status and the API's own error fields).
// There is deliberately no write method on this class. Bids are placed through a separate BidWriter (Phase 3).

export interface RateLimitInfo {
  limit: string | null;
  /** Remaining calls in the current 60-second window. The hourly count is not visible and must be tracked locally. */
  remaining: number | null;
}

export interface FlnResponse<T = unknown> {
  status: number;
  body: T;
  rateLimit: RateLimitInfo;
  ms: number;
}

export type QueryParams = Record<string, string | number | boolean | null | undefined | readonly (string | number)[]>;

export interface FreelancerReader {
  get<T = unknown>(path: string, params?: QueryParams): Promise<FlnResponse<T>>;
}

export class FlnError extends Error {
  readonly status: number | null;
  readonly errorCode: string | null;
  readonly retryable: boolean;
  /** True when retrying cannot help (bad or expired token, missing scope). */
  readonly fatal: boolean;

  constructor(message: string, opts: { status?: number | null; errorCode?: string | null; retryable?: boolean; fatal?: boolean } = {}) {
    super(message);
    this.name = "FlnError";
    this.status = opts.status ?? null;
    this.errorCode = opts.errorCode ?? null;
    this.retryable = opts.retryable ?? false;
    this.fatal = opts.fatal ?? false;
  }
}

export function buildUrl(baseUrl: string, path: string, params: QueryParams = {}): URL {
  const url = new URL(baseUrl.replace(/\/+$/, "") + path);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === false) continue;
    if (Array.isArray(value)) for (const v of value as (string | number)[]) url.searchParams.append(`${key}[]`, String(v));
    else url.searchParams.append(key, value === true ? "true" : String(value));
  }
  return url;
}

export interface FlnClientOptions {
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class FlnClient implements FreelancerReader {
  readonly #token: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: FlnClientOptions) {
    if (!options.token) throw new Error("a Freelancer token is required");
    this.#token = options.token;
    this.#baseUrl = options.baseUrl ?? "https://www.freelancer.com";
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** GET only. */
  async get<T = unknown>(path: string, params: QueryParams = {}): Promise<FlnResponse<T>> {
    const url = buildUrl(this.#baseUrl, path, params);
    const started = Date.now();
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method: "GET",
        headers: { "freelancer-oauth-v1": this.#token },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (e) {
      const err = e as { cause?: { code?: string }; name?: string };
      throw new FlnError(`network error (${err.cause?.code ?? err.name ?? "unknown"})`, { retryable: true });
    }

    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* non-JSON body */
    }

    const remainingHeader = res.headers.get("ratelimit-remaining");
    const rateLimit: RateLimitInfo = {
      limit: res.headers.get("ratelimit-limit"),
      remaining: remainingHeader === null ? null : Number(remainingHeader),
    };

    if (!res.ok) {
      const b = (body ?? {}) as { error_code?: unknown; message?: unknown };
      const errorCode = typeof b.error_code === "string" ? b.error_code : null;
      const message = typeof b.message === "string" ? b.message : null;
      const detail = [errorCode, message].filter(Boolean).join(" ");
      throw new FlnError(`HTTP ${res.status}${detail ? ` ${detail}` : ""}`, {
        status: res.status,
        errorCode,
        retryable: res.status === 429 || res.status >= 500,
        fatal: res.status === 401 || res.status === 403,
      });
    }
    return { status: res.status, body: body as T, rateLimit, ms: Date.now() - started };
  }
}

/** Creates a reader bound to one token. The container supplies this so modules never construct clients themselves. */
export type ReaderFactory = (token: string) => FreelancerReader;

export function createReaderFactory(baseUrl: string, fetchImpl?: typeof fetch): ReaderFactory {
  return (token) => new FlnClient({ token, baseUrl, ...(fetchImpl ? { fetchImpl } : {}) });
}
