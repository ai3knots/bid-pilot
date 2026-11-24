// Minimal read-only Freelancer API client.
// The token lives in a private field: it cannot leak through console.log(client), JSON.stringify(client),
// or error messages (messages are built only from the HTTP status and the API's own error fields).

export class FlnError extends Error {
  constructor(message, { status = null, errorCode = null, retryable = false, fatal = false } = {}) {
    super(message);
    this.name = "FlnError";
    this.status = status;
    this.errorCode = errorCode;
    this.retryable = retryable;
    this.fatal = fatal; // true when retrying cannot help (bad or expired token, missing scope)
  }
}

export function buildUrl(baseUrl, path, params = {}) {
  const url = new URL(baseUrl.replace(/\/+$/, "") + path);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === false) continue;
    if (Array.isArray(value)) value.forEach((v) => url.searchParams.append(`${key}[]`, String(v)));
    else url.searchParams.append(key, value === true ? "true" : String(value));
  }
  return url;
}

export class FlnClient {
  #token;

  constructor({ token, baseUrl = "https://www.freelancer.com", fetchImpl = globalThis.fetch, timeoutMs = 20_000 }) {
    if (!token) throw new Error("FLN_TOKEN is not set");
    this.#token = token;
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** GET only. This client has no write method on purpose. */
  async get(path, params = {}) {
    const url = buildUrl(this.baseUrl, path, params);
    const started = Date.now();
    let res;
    try {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers: { "freelancer-oauth-v1": this.#token },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new FlnError(`network error (${e.cause?.code ?? e.name})`, { retryable: true });
    }

    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-JSON body */ }

    const remainingHeader = res.headers.get("ratelimit-remaining");
    const rateLimit = {
      limit: res.headers.get("ratelimit-limit"),
      remaining: remainingHeader === null ? null : Number(remainingHeader),
    };

    if (!res.ok) {
      const errorCode = body?.error_code ?? null;
      const detail = [errorCode, body?.message].filter(Boolean).join(" ");
      throw new FlnError(`HTTP ${res.status}${detail ? ` ${detail}` : ""}`, {
        status: res.status,
        errorCode,
        retryable: res.status === 429 || res.status >= 500,
        fatal: res.status === 401 || res.status === 403,
      });
    }
    return { status: res.status, body, rateLimit, ms: Date.now() - started };
  }
}
