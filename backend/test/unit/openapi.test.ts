import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { apiMounts, buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import type { Env } from "../../src/config/env.js";
import type { Container } from "../../src/container.js";
import { buildOpenApi, catalog, toOpenApiPath, type DocMount, type OperationDoc } from "../../src/docs/index.js";
import { validate } from "../../src/shared/http/validate.js";
import { captureLogger } from "../helpers/captureLogger.js";

type Json = Record<string, any>;
const info = { title: "T", version: "1", description: "d", sessionCookie: "sid" };
const noop = (): void => undefined;

/** A container whose every dependency is an inert stand-in: enough to build the routers, which only store them. */
function stubContainer(env: Partial<Env> = {}): Container {
  const inert: object = new Proxy(function () {}, { get: () => inert, apply: () => inert, construct: () => inert });
  const parts: Record<string, unknown> = { env: { NODE_ENV: "test", SESSION_TTL_SECONDS: 60, BIDS_LIVE: false, ...env }, logger: captureLogger().logger };
  return new Proxy({}, { get: (_t, key: string) => parts[key] ?? inert }) as unknown as Container;
}

describe("toOpenApiPath", () => {
  it("turns :params into {params} and drops a router's own slash", () => {
    expect(toOpenApiPath("/accounts/:accountId/skills", "/")).toBe("/accounts/{accountId}/skills");
    expect(toOpenApiPath("/accounts", "/:accountId/token")).toBe("/accounts/{accountId}/token");
    expect(toOpenApiPath("/auth", "/login")).toBe("/auth/login");
  });
});

describe("buildOpenApi on a small router", () => {
  const body = z.object({ name: z.string().min(1), size: z.number().int().max(10).optional() });
  const query = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10), q: z.string() });
  const params = z.object({ id: z.coerce.number().int().positive() });
  const router = Router();
  router.get("/", validate({ query }), noop);
  router.post("/", validate({ body }), noop);
  router.put("/:id", validate({ params, body }), noop);
  router.delete("/:id", noop);
  const mounts: DocMount[] = [{ path: "/things", tag: "Things", router, access: "session" }];
  const docs: Record<string, OperationDoc> = {
    "GET /things": { summary: "List", returns: "A page." },
    "POST /things": { summary: "Create", status: 201 },
    "PUT /things/{id}": { summary: "Replace" },
    "DELETE /things/{id}": { summary: "Delete", public: true },
  };
  const built = buildOpenApi(mounts, docs, info);
  const paths = built.document["paths"] as Json;

  it("finds every route and reports nothing missing or stale", () => {
    expect(built.operations.sort()).toEqual(Object.keys(docs).sort());
    expect(built.undocumented).toEqual([]);
    expect(built.stale).toEqual([]);
  });

  it("reports an undocumented route and a stale entry", () => {
    const r = buildOpenApi(mounts, { "GET /things": { summary: "x" }, "GET /gone": { summary: "y" } }, info);
    expect(r.undocumented).toContain("POST /things");
    expect(r.stale).toEqual(["GET /gone"]);
    expect(((r.document["paths"] as Json)["/things"] as Json)["post"].summary).toBe("(undocumented)");
  });

  it("reads query parameters from the validation schema, with the number a coercion produces", () => {
    const params = paths["/things"].get.parameters as Json[];
    expect(params.find((p) => p.name === "limit")).toMatchObject({ in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 50, default: 10 } });
    expect(params.find((p) => p.name === "q")).toMatchObject({ in: "query", required: true, schema: { type: "string" } });
  });

  it("reads the request body, and marks it required", () => {
    const rb = paths["/things"].post.requestBody as Json;
    expect(rb.required).toBe(true);
    expect(rb.content["application/json"].schema).toMatchObject({ type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1 } } });
  });

  it("uses the success status from the catalog and adds the failures the route can produce", () => {
    expect(Object.keys(paths["/things"].post.responses).sort()).toEqual(["201", "400", "401"]);
    expect(Object.keys(paths["/things/{id}"].put.responses).sort()).toEqual(["200", "400", "401", "404"]);
  });

  it("documents path parameters, from the schema when there is one and as an integer otherwise", () => {
    expect(paths["/things/{id}"].put.parameters[0]).toMatchObject({ name: "id", in: "path", required: true, schema: { type: "integer", exclusiveMinimum: 0 } });
    expect(paths["/things/{id}"].delete.parameters[0]).toMatchObject({ name: "id", in: "path", required: true });
  });

  it("requires a session unless the catalog says the operation is public", () => {
    expect(paths["/things"].get.security).toEqual([{ sessionCookie: [] }]);
    expect(paths["/things/{id}"].delete.security).toEqual([]);
  });

  it("drops the noisy safe-integer bound Zod adds", () => {
    expect(JSON.stringify(built.document)).not.toContain("9007199254740991");
  });
});

describe("the real API's documentation", () => {
  const container = stubContainer();
  const built = buildOpenApi(apiMounts(container), catalog, { ...info, sessionCookie: "bp_sid" });
  const doc: Json = built.document;

  it("documents every operation, and has no entry for one that does not exist", () => {
    expect(built.undocumented, "routes missing from src/docs/catalog.ts").toEqual([]);
    expect(built.stale, "catalog entries with no route").toEqual([]);
  });

  it("covers the whole API (a route added without being mounted in apiMounts would not show here)", () => {
    expect(built.operations.length).toBeGreaterThanOrEqual(55);
    expect(built.operations).toContain("POST /accounts/{accountId}/projects/{projectId}/bids");
    expect(built.operations).toContain("GET /events");
    expect(built.operations).toContain("PUT /admin/kill-switch");
  });

  it("gives every operation a unique id, a tag, a summary and a success response", () => {
    const ids = new Set<string>();
    for (const [path, item] of Object.entries<Json>(doc["paths"])) {
      for (const [method, op] of Object.entries<Json>(item)) {
        expect(op["summary"], `${method} ${path}`).toBeTruthy();
        expect(op["tags"], `${method} ${path}`).toHaveLength(1);
        expect(Object.keys(op["responses"]).some((s) => s.startsWith("2")), `${method} ${path}`).toBe(true);
        expect(ids.has(op["operationId"]), `duplicate operationId ${op["operationId"]}`).toBe(false);
        ids.add(op["operationId"]);
      }
    }
  });

  it("declares every {param} in a path, and every $ref resolves", () => {
    const text = JSON.stringify(doc);
    for (const m of text.matchAll(/"\$ref":"#\/components\/schemas\/([A-Za-z]+)"/g)) expect(doc["components"].schemas[m[1] as string]).toBeDefined();
    for (const [path, item] of Object.entries<Json>(doc["paths"])) {
      const wanted = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const [method, op] of Object.entries<Json>(item)) {
        const declared = ((op["parameters"] ?? []) as Json[]).filter((p) => p["in"] === "path").map((p) => p["name"]);
        expect(declared.sort(), `${method} ${path}`).toEqual([...wanted].sort());
      }
    }
  });

  it("marks only login, logout and the code step of a sign-in as needing no session", () => {
    const open = Object.entries<Json>(doc["paths"]).flatMap(([path, item]) => Object.entries<Json>(item).filter(([, op]) => (op["security"] as unknown[]).length === 0).map(([m]) => `${m.toUpperCase()} ${path}`));
    expect(open.sort()).toEqual(["POST /auth/2fa/verify", "POST /auth/login", "POST /auth/logout"]);
  });

  it("marks the admin routes, and documents the manual bid's body and Idempotency-Key", () => {
    const kill = doc["paths"]["/admin/kill-switch"] as Json;
    expect(kill["put"].description).toContain("Administrators only");
    expect(Object.keys(kill["put"].responses)).toContain("403");

    const place = doc["paths"]["/accounts/{accountId}/projects/{projectId}/bids"].post as Json;
    expect(place.requestBody.required).toBe(false); // an empty body is Place Bid
    expect(place.requestBody.content["application/json"].schema.properties).toHaveProperty("periodDays");
    expect(place.parameters.map((p: Json) => p["name"])).toContain("Idempotency-Key");
    expect(place.description).toContain("simulated");
  });

  it("documents the event stream as text/event-stream", () => {
    expect(doc["paths"]["/events"].get.responses["200"].content).toHaveProperty("text/event-stream");
  });

  it("never contains a secret-looking value", () => {
    expect(JSON.stringify(doc)).not.toMatch(/password":"[^"]|FLN_TOKEN|TOKEN_ENC_KEY|postgres:\/\//);
  });
});

describe("serving the documentation", () => {
  function app(env: Partial<Env>) {
    const c = stubContainer(env);
    return createApp({ env: c.env, logger: c.logger, health: c.health }, buildApiRouter(c));
  }

  it("serves the page, the document and the three scripts and styles without a login", async () => {
    const a = app({});
    const page = await request(a).get("/api/v1/docs");
    expect(page.status).toBe(200);
    expect(page.text).toContain("/api/v1/docs/assets/swagger-ui-bundle.js");
    expect(page.text).not.toMatch(/<script>|https?:\/\/(?!localhost)/); // no inline script, nothing from another host

    const spec = await request(a).get("/api/v1/docs/openapi.json");
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(spec.body.servers).toEqual([{ url: "/api/v1" }]);

    for (const file of ["swagger-ui-bundle.js", "swagger-ui.css", "favicon-32x32.png"]) {
      expect((await request(a).get(`/api/v1/docs/assets/${file}`)).status, file).toBe(200);
    }
    const init = await request(a).get("/api/v1/docs/init.js");
    expect(init.text).toContain('"/api/v1/docs/openapi.json"');
  });

  it("serves nothing else from the swagger package", async () => {
    const a = app({});
    for (const file of ["swagger-ui-bundle.js.map", "index.html", "..%2Fpackage.json", "swagger-initializer.js"]) {
      // Anything not on the list falls through to the session check (401) or, with a session, a 404.
      const res = await request(a).get(`/api/v1/docs/assets/${file}`);
      expect(res.status, file).not.toBe(200);
      expect(res.text, file).not.toContain("swagger-ui-dist");
    }
  });

  it("keeps the default content security policy, which allows only same-origin scripts", async () => {
    const res = await request(app({})).get("/api/v1/docs");
    expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(res.headers["content-security-policy"]).toContain("script-src-attr 'none'");
  });

  it("is off in production unless API_DOCS is true, and on in development unless it is false", async () => {
    const status = async (env: Partial<Env>) => (await request(app(env)).get("/api/v1/docs")).status;
    expect(await status({ NODE_ENV: "production" })).not.toBe(200); // falls through to the session check
    expect(await status({ NODE_ENV: "production", API_DOCS: true })).toBe(200);
    expect(await status({ NODE_ENV: "development", API_DOCS: false })).not.toBe(200);
    expect(await status({ NODE_ENV: "development" })).toBe(200);
  });

  it("states whether real bids are enabled on this server", async () => {
    const off = await request(app({ BIDS_LIVE: false })).get("/api/v1/docs/openapi.json");
    expect(off.body.info.description).toContain("only records it as `simulated`");
    const on = await request(app({ BIDS_LIVE: true })).get("/api/v1/docs/openapi.json");
    expect(on.body.info.description).toContain("Real bids are enabled");
  });
});
