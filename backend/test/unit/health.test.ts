import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import type { Container } from "../../src/container.js";
import type { Env } from "../../src/config/env.js";
import { HealthService, type ReadinessProbe } from "../../src/modules/health/index.js";
import { createLifecycle } from "../../src/shared/domain/lifecycle.js";
import { captureLogger } from "../helpers/captureLogger.js";

const ok = (name: string): ReadinessProbe => ({ name, check: () => Promise.resolve() });
const failing = (name: string): ReadinessProbe => ({ name, check: () => Promise.reject(new Error("connection refused at 10.0.0.1")) });
const hanging = (name: string): ReadinessProbe => ({ name, check: () => new Promise(() => undefined) });

describe("HealthService", () => {
  it("is ready when every probe passes", async () => {
    const s = new HealthService([ok("postgres"), ok("redis")], createLifecycle());
    expect(await s.ready()).toEqual({ ready: true, checks: { postgres: "ok", redis: "ok" } });
  });

  it("is not ready when a probe fails, and says which one", async () => {
    const s = new HealthService([ok("postgres"), failing("redis")], createLifecycle());
    expect(await s.ready()).toEqual({ ready: false, checks: { postgres: "ok", redis: "fail" } });
  });

  it("treats a hanging probe as failed after the timeout", async () => {
    const s = new HealthService([hanging("postgres")], createLifecycle(), 50);
    const started = Date.now();
    expect((await s.ready()).checks).toEqual({ postgres: "fail" });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reports draining without calling any probe", async () => {
    let called = false;
    const lifecycle = createLifecycle();
    const s = new HealthService([{ name: "postgres", check: () => ((called = true), Promise.resolve()) }], lifecycle);
    lifecycle.draining = true;
    expect(await s.ready()).toEqual({ ready: false, checks: { postgres: "draining" } });
    expect(called).toBe(false);
  });

  it("liveness never depends on dependencies", () => {
    expect(new HealthService([failing("postgres")], createLifecycle()).live()).toEqual({ status: "ok" });
  });
});

function appWith(probes: ReadinessProbe[]) {
  const lifecycle = createLifecycle();
  const log = captureLogger();
  const container = {
    env: { NODE_ENV: "test" } as Env,
    logger: log.logger,
    health: new HealthService(probes, lifecycle),
  } as unknown as Container;
  return { app: createApp(container), lifecycle, log };
}

describe("health routes", () => {
  it("GET /health/live is 200 even when dependencies are down", async () => {
    const { app } = appWith([failing("postgres")]);
    expect((await request(app).get("/health/live")).status).toBe(200);
  });

  it("GET /health/ready is 200 or 503 and never leaks error text", async () => {
    const up = appWith([ok("postgres")]);
    expect((await request(up.app).get("/health/ready")).status).toBe(200);
    const down = appWith([failing("postgres")]);
    const res = await request(down.app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain("10.0.0.1");
  });

  it("flips to 503 while draining", async () => {
    const { app, lifecycle } = appWith([ok("postgres")]);
    lifecycle.draining = true;
    expect((await request(app).get("/health/ready")).status).toBe(503);
  });

  it("never logs credentials sent by a client (headers are redacted)", async () => {
    const { app, log } = appWith([ok("postgres")]);
    await request(app).get("/api/v1/does-not-exist").set("Authorization", "Bearer SECRET-TOKEN-VALUE-0123456789").set("Cookie", "sid=SECRET-TOKEN-VALUE-0123456789");
    expect(log.text()).not.toContain("SECRET-TOKEN-VALUE-0123456789");
  });

  it("sets security headers and does not advertise Express", async () => {
    const { app } = appWith([ok("postgres")]);
    const res = await request(app).get("/health/live");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-request-id"]).toBeTruthy();
  });
});
