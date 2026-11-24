import { test } from "node:test";
import assert from "node:assert/strict";
import { FlnClient, FlnError, buildUrl } from "../src/flnClient.mjs";

const TOKEN = "SECRET-TOKEN-VALUE-123";
const reply = (status, body, headers = {}) => async () => new Response(JSON.stringify(body), { status, headers });

test("sends the token in the freelancer-oauth-v1 header and reads rate-limit headers", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url: String(url), headers: init.headers, method: init.method };
    return new Response(JSON.stringify({ status: "success", result: {} }), { status: 200, headers: { "ratelimit-limit": "200, 200;window=60", "ratelimit-remaining": "197" } });
  };
  const c = new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl });
  const r = await c.get("/api/x/", { jobs: [1, 2], compact: true, skip: false, nothing: undefined });
  assert.equal(seen.headers["freelancer-oauth-v1"], TOKEN);
  assert.equal(seen.method, "GET");
  assert.equal(r.rateLimit.remaining, 197);
  assert.match(seen.url, /jobs%5B%5D=1&jobs%5B%5D=2&compact=true$/); // array params as jobs[]=1&jobs[]=2; false and undefined dropped
});

test("the token never appears in errors or when the client is printed", async () => {
  const c = new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl: reply(401, { error_code: "RestExceptionCodes.NOT_AUTHENTICATED", message: "You must be logged in" }) });
  await assert.rejects(() => c.get("/api/x/"), (e) => {
    assert.ok(e instanceof FlnError);
    assert.doesNotMatch(e.message + JSON.stringify(e) + String(e.stack), new RegExp(TOKEN));
    return true;
  });
  assert.doesNotMatch(JSON.stringify(c), new RegExp(TOKEN));
  assert.doesNotMatch(String(Object.values(c)), new RegExp(TOKEN));
});

test("the client is read-only: it exposes no method that could write", () => {
  const c = new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl: reply(200, {}) });
  for (const name of ["post", "put", "patch", "delete", "request"]) assert.equal(typeof c[name], "undefined", name);
});

test("401 and 403 are fatal, 429 and 5xx are retryable, other 4xx are neither", async () => {
  const of = (status) => new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl: reply(status, { error_code: "X", message: "m" }) }).get("/a").catch((e) => e);
  const e401 = await of(401), e403 = await of(403), e429 = await of(429), e500 = await of(500), e400 = await of(400);
  assert.deepEqual([e401.fatal, e403.fatal], [true, true]);
  assert.deepEqual([e429.retryable, e500.retryable], [true, true]);
  assert.deepEqual([e400.fatal, e400.retryable], [false, false]);
  assert.equal(e403.errorCode, "X");
});

test("a network failure is retryable", async () => {
  const c = new FlnClient({ token: TOKEN, baseUrl: "https://example.test", fetchImpl: async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); } });
  const e = await c.get("/a").catch((x) => x);
  assert.equal(e.retryable, true);
  assert.match(e.message, /ECONNRESET/);
});

test("a missing token fails fast", () => {
  assert.throws(() => new FlnClient({ token: "" }), /FLN_TOKEN/);
});

test("buildUrl handles trailing slashes on the base URL", () => {
  assert.equal(String(buildUrl("https://example.test/", "/api/x", { a: 1 })), "https://example.test/api/x?a=1");
});
