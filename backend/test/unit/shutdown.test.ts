import { createServer, type ServerResponse } from "node:http";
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

  describe("a response that never ends (a server-sent event stream)", () => {
    /** Starts a server with one open stream, shuts it down, and reports how that went. */
    async function shutDownWithOpenStream(endStreamsOnDrain: boolean, timeoutMs: number) {
      const open: ServerResponse[] = [];
      const server = createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(": open\n\n");
        open.push(res);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as { port: number }).port;
      const controller = new AbortController();
      const client = fetch(`http://127.0.0.1:${port}/`, { signal: controller.signal }).then((r) => r.text()).catch(() => "aborted");
      while (!open.length) await new Promise((r) => setTimeout(r, 10));

      const exits: number[] = [];
      let markExited!: () => void;
      const exited = new Promise<void>((resolve) => {
        markExited = resolve;
      });
      const shutdown = createShutdown({
        logger: captureLogger().logger,
        lifecycle: createLifecycle(),
        timeoutMs,
        server,
        closers: [],
        ...(endStreamsOnDrain ? { onDrain: () => open.forEach((res) => res.end()) } : {}),
        exit: (code) => {
          exits.push(code);
          markExited();
        },
      });
      const started = Date.now();
      void shutdown("SIGTERM");
      await exited;
      const elapsed = Date.now() - started;
      controller.abort();
      await client;
      server.closeAllConnections();
      return { exits, elapsed };
    }

    it("shuts down promptly and cleanly when the drain hook ends the streams", async () => {
      const r = await shutDownWithOpenStream(true, 5_000);
      expect(r.exits).toEqual([0]);
      expect(r.elapsed).toBeLessThan(2_000);
    });

    it("without the hook the open stream blocks the server from closing until the time budget forces an exit", async () => {
      const r = await shutDownWithOpenStream(false, 400);
      expect(r.exits).toEqual([1]);
      expect(r.elapsed).toBeGreaterThanOrEqual(350);
    });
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
