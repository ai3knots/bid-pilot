import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { createShutdown, type Closer } from "../../src/infra/http/shutdown.js";
import { createLifecycle } from "../../src/shared/domain/lifecycle.js";
import { captureLogger } from "../helpers/captureLogger.js";

function setup(closers: Closer[], timeoutMs = 5_000) {
  const lifecycle = createLifecycle();
  const exits: number[] = [];
  let markExited!: () => void;
  const exited = new Promise<void>((resolve) => {
    markExited = resolve;
  });
  const shutdown = createShutdown({
    logger: captureLogger().logger,
    lifecycle,
    timeoutMs,
    closers,
    exit: (code) => {
      exits.push(code);
      markExited();
    },
  });
  return { lifecycle, exits, exited, shutdown };
}

const never = (): Promise<void> => new Promise<void>(() => undefined);

describe("graceful shutdown", () => {
  it("drains, closes in order and exits 0", async () => {
    const order: string[] = [];
    const s = setup([
      { name: "redis", close: () => (order.push("redis"), Promise.resolve()) },
      { name: "postgres", close: () => (order.push("postgres"), Promise.resolve()) },
    ]);
    void s.shutdown("SIGTERM");
    await s.exited;
    expect(s.lifecycle.draining).toBe(true);
    expect(order).toEqual(["redis", "postgres"]);
    expect(s.exits).toEqual([0]);
  });

  it("keeps closing after one closer fails, then exits 1", async () => {
    const order: string[] = [];
    const s = setup([
      { name: "redis", close: () => Promise.reject(new Error("boom")) },
      { name: "postgres", close: () => (order.push("postgres"), Promise.resolve()) },
    ]);
    void s.shutdown("SIGTERM");
    await s.exited;
    expect(order).toEqual(["postgres"]);
    expect(s.exits).toEqual([1]);
  });

  it("forces exit 1 on a second signal", async () => {
    const s = setup([{ name: "slow", close: never }]);
    void s.shutdown("SIGTERM");
    await s.shutdown("SIGINT");
    await s.exited;
    expect(s.exits).toEqual([1]);
  });

  it("forces exit 1 when the time budget runs out", async () => {
    const s = setup([{ name: "slow", close: never }], 50);
    void s.shutdown("SIGTERM");
    await s.exited;
    expect(s.exits).toEqual([1]);
  });

  it("stops accepting connections and exits 0 when the server closes", async () => {
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const exits: number[] = [];
    let markExited!: () => void;
    const exited = new Promise<void>((resolve) => {
      markExited = resolve;
    });
    const shutdown = createShutdown({
      logger: captureLogger().logger,
      lifecycle: createLifecycle(),
      timeoutMs: 5_000,
      server,
      closers: [],
      exit: (code) => {
        exits.push(code);
        markExited();
      },
    });
    void shutdown("SIGTERM");
    await exited;
    expect(server.listening).toBe(false);
    expect(exits).toEqual([0]);
  });
});
