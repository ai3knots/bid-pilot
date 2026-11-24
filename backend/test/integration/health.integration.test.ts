import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { captureLogger } from "../helpers/captureLogger.js";

let infra: TestInfra;
let container: Container;
let app: ReturnType<typeof createApp>;

async function waitForReady(expected: number, timeoutMs = 20_000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  let status = 0;
  while (Date.now() < deadline) {
    status = (await request(app).get("/health/ready")).status;
    if (status === expected) return status;
    await new Promise((r) => setTimeout(r, 250));
  }
  return status;
}

beforeAll(async () => {
  infra = await startInfra();
  container = createContainer(infra.env, "test", { logger: captureLogger().logger });
  app = createApp(container);
});

afterAll(async () => {
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

describe("readiness against real PostgreSQL and Redis", () => {
  it("is ready when both are up", async () => {
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body.checks).toEqual({ postgres: "ok", redis: "ok" });
  });

  it("turns 503 within 5 s when PostgreSQL stops answering, and recovers", async () => {
    await infra.pause("postgres");
    try {
      const started = Date.now();
      expect(await waitForReady(503, 5_000)).toBe(503);
      expect(Date.now() - started).toBeLessThan(5_000);
      expect((await request(app).get("/health/ready")).body.checks.postgres).toBe("fail");
      expect((await request(app).get("/health/live")).status).toBe(200);
    } finally {
      await infra.unpause("postgres");
    }
    expect(await waitForReady(200)).toBe(200);
  });

  it("turns 503 when Redis stops answering, and recovers", async () => {
    await infra.pause("redis");
    try {
      expect(await waitForReady(503, 5_000)).toBe(503);
      expect((await request(app).get("/health/ready")).body.checks.redis).toBe("fail");
    } finally {
      await infra.unpause("redis");
    }
    expect(await waitForReady(200)).toBe(200);
  });
});
