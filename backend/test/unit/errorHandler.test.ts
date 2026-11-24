import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createErrorHandler, notFoundHandler } from "../../src/infra/http/errorHandler.js";
import { ConflictError, NotFoundError, RateLimitedError, UpstreamError } from "../../src/shared/errors/appError.js";
import { requestId } from "../../src/shared/http/requestId.js";
import { validate, getValid } from "../../src/shared/http/validate.js";
import { captureLogger } from "../helpers/captureLogger.js";

function buildApp() {
  const log = captureLogger();
  const app = express();
  app.use(requestId);
  app.use(express.json({ limit: "1kb" }));
  app.get("/not-found", () => {
    throw new NotFoundError("Template not found");
  });
  app.get("/conflict", () => {
    throw new ConflictError("Already exists", { field: "name" });
  });
  app.get("/limited", () => {
    throw new RateLimitedError("Slow down", 7);
  });
  app.get("/upstream", () => {
    throw new UpstreamError("Freelancer error", { status: 403 }, { cause: new Error("secret upstream body token=abc123") });
  });
  app.get("/boom", () => {
    throw new Error("database password is hunter2");
  });
  app.get("/async-boom", async () => {
    await Promise.resolve();
    throw new Error("async failure with token=abc123");
  });
  app.post(
    "/items/:id",
    validate({
      params: z.object({ id: z.coerce.number().int().positive() }),
      body: z.object({ name: z.string().min(1) }),
    }),
    (_req, res) => {
      const v = getValid<{ id: number }, unknown, { name: string }>(res);
      res.json({ id: v.params.id, name: v.body.name });
    },
  );
  app.use(notFoundHandler);
  app.use(createErrorHandler(log.logger));
  return { app, log };
}

describe("error handling", () => {
  it("maps AppError subclasses to the envelope with a request id", async () => {
    const { app } = buildApp();
    const res = await request(app).get("/not-found").set("X-Request-Id", "req-12345678");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: "Template not found", requestId: "req-12345678" } });
    expect(res.headers["x-request-id"]).toBe("req-12345678");
  });

  it("includes client-safe details", async () => {
    const { app } = buildApp();
    const res = await request(app).get("/conflict");
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ field: "name" });
  });

  it("sets Retry-After for rate limits", async () => {
    const { app } = buildApp();
    const res = await request(app).get("/limited");
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("7");
  });

  it("hides internals of unexpected errors (sync and async) but logs them", async () => {
    const { app, log } = buildApp();
    for (const path of ["/boom", "/async-boom"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(500);
      expect(res.body.error).toMatchObject({ code: "INTERNAL", message: "Internal server error" });
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|abc123/);
    }
    expect(log.text()).toContain("unhandled error");
  });

  it("does not leak the cause of an upstream error to the client", async () => {
    const { app } = buildApp();
    const res = await request(app).get("/upstream");
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("UPSTREAM_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("abc123");
  });

  it("returns a 404 envelope for unknown routes", async () => {
    const { app } = buildApp();
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 400 for malformed JSON and 413 for oversized bodies", async () => {
    const { app } = buildApp();
    const bad = await request(app).post("/items/1").set("Content-Type", "application/json").send("{not json");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_FAILED");
    const big = await request(app).post("/items/1").send({ name: "x".repeat(5000) });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });
});

describe("validate middleware", () => {
  it("passes typed, coerced values to the handler", async () => {
    const { app } = buildApp();
    const res = await request(app).post("/items/42").send({ name: "x", extra: "stripped" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: 42, name: "x" });
  });

  it("reports field paths without echoing submitted values", async () => {
    const { app } = buildApp();
    const res = await request(app).post("/items/abc").send({ name: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    const details = res.body.error.details as { in: string; path: string }[];
    expect(details.map((d) => `${d.in}:${d.path}`).sort()).toEqual(["body:name", "params:id"]);
    expect(JSON.stringify(res.body)).not.toContain("abc");
  });
});
