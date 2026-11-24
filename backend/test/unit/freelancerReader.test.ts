import { describe, expect, it } from "vitest";
import { FlnClient, FlnError, buildUrl } from "../../src/infra/freelancer/reader.js";

const TOKEN = "SECRET-TOKEN-VALUE-123";
const reply = (status: number, body: unknown, headers: Record<string, string> = {}): typeof fetch => () => Promise.resolve(new Response(JSON.stringify(body), { status, headers }));
const client = (fetchImpl: typeof fetch) => new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl });

describe("FlnClient (ported from the ingestor)", () => {
  it("sends the token in the freelancer-oauth-v1 header and reads rate-limit headers", async () => {
    let seen: { url: string; headers: Record<string, string>; method: string } | undefined;
    const fetchImpl: typeof fetch = (url, init) => {
      seen = { url: typeof url === "string" ? url : url instanceof URL ? url.href : url.url, headers: init?.headers as Record<string, string>, method: init?.method ?? "" };
      return Promise.resolve(new Response(JSON.stringify({ status: "success", result: {} }), { status: 200, headers: { "ratelimit-limit": "200, 200;window=60", "ratelimit-remaining": "197" } }));
    };
    const r = await client(fetchImpl).get("/api/x/", { jobs: [1, 2], compact: true, skip: false, nothing: undefined });
    expect(seen?.headers["freelancer-oauth-v1"]).toBe(TOKEN);
    expect(seen?.method).toBe("GET");
    expect(r.rateLimit.remaining).toBe(197);
    expect(seen?.url).toMatch(/jobs%5B%5D=1&jobs%5B%5D=2&compact=true$/);
  });

  it("the token never appears in errors or when the client is printed", async () => {
    const c = client(reply(401, { error_code: "RestExceptionCodes.NOT_AUTHENTICATED", message: "You must be logged in" }));
    const e = (await c.get("/api/x/").catch((x: unknown) => x)) as FlnError;
    expect(e).toBeInstanceOf(FlnError);
    expect(e.message + JSON.stringify(e) + String(e.stack)).not.toContain(TOKEN);
    expect(JSON.stringify(c)).not.toContain(TOKEN);
    expect(String(Object.values(c))).not.toContain(TOKEN);
  });

  it("is read-only: it exposes no method that could write", () => {
    const c = client(reply(200, {})) as unknown as Record<string, unknown>;
    for (const name of ["post", "put", "patch", "delete", "request"]) expect(c[name]).toBeUndefined();
  });

  it("401 and 403 are fatal, 429 and 5xx are retryable, other 4xx are neither", async () => {
    const of = (status: number): Promise<FlnError> => client(reply(status, { error_code: "X", message: "m" })).get("/a").then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as FlnError);
    const [e401, e403, e429, e500, e400] = await Promise.all([of(401), of(403), of(429), of(500), of(400)]);
    expect([e401.fatal, e403.fatal]).toEqual([true, true]);
    expect([e429.retryable, e500.retryable]).toEqual([true, true]);
    expect([e400.fatal, e400.retryable]).toEqual([false, false]);
    expect(e403.errorCode).toBe("X");
  });

  it("a network failure is retryable", async () => {
    const c = client(() => Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } })));
    const e = (await c.get("/a").catch((x: unknown) => x)) as FlnError;
    expect(e.retryable).toBe(true);
    expect(e.message).toMatch(/ECONNRESET/);
  });

  it("a missing token fails fast", () => {
    expect(() => new FlnClient({ token: "" })).toThrow(/token is required/);
  });

  it("buildUrl handles trailing slashes on the base URL", () => {
    expect(String(buildUrl("https://example.test/", "/api/x", { a: 1 }))).toBe("https://example.test/api/x?a=1");
  });
});
