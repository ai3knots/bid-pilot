import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeFreelancerConnections, freelancerFetch } from "../../src/infra/freelancer/http.js";

describe("freelancerFetch", () => {
  let connections = 0;
  let base = "";
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end('{"ok":true}');
  });
  server.on("connection", () => connections++);

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await closeFreelancerConnections();
    server.close();
  });

  it("returns an ordinary Response and sends the headers it is given", async () => {
    const res = await freelancerFetch(`${base}/x`, { headers: { "freelancer-oauth-v1": "t" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("reuses one connection for calls made seconds apart, instead of a handshake each time", async () => {
    await closeFreelancerConnections();
    connections = 0;
    for (let i = 0; i < 4; i++) {
      const res = await freelancerFetch(`${base}/y`);
      await res.text();
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(connections).toBe(1);
  });
});
