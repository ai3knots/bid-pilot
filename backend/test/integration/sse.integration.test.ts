import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { MAX_STREAMS_PER_USER, SseHub } from "../../src/modules/notifications/index.js";
import { seededRng } from "../../src/shared/domain/random.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { FakeFreelancer } from "../helpers/fakeFreelancer.js";
import { rawDetails, rawProject, type RawProjectOptions } from "../helpers/rawApi.js";

const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
const PASSWORD = "correct horse battery staple";

const clock = { ms: Date.parse("2026-11-24T12:00:00.000Z") };
const secondsAgo = (s: number) => Math.floor((clock.ms - s * 1000) / 1000);

interface SseEvent {
  id?: string;
  event: string;
  data: string;
}

/** A minimal server-sent events client on fetch: it reads the stream, parses the frames and lets a test wait for one. */
class SseClient {
  readonly events: SseEvent[] = [];
  readonly status: number;
  readonly headers: Headers;
  private readonly controller = new AbortController();
  private waiters: (() => void)[] = [];
  private done = false;

  /** For a response that is not a stream (an error), the whole body, already read. */
  readonly body: string;

  private constructor(res: Response, controller: AbortController, body: string | null) {
    this.status = res.status;
    this.headers = res.headers;
    this.controller = controller;
    this.body = body ?? "";
    if (body === null && res.body) void this.read(res.body);
    else this.done = true;
  }

  static async open(url: string, cookie: string): Promise<SseClient> {
    const controller = new AbortController();
    const res = await fetch(url, { headers: { cookie, accept: "text/event-stream" }, signal: controller.signal });
    const isStream = res.headers.get("content-type")?.includes("text/event-stream") ?? false;
    return new SseClient(res, controller, isStream ? null : await res.text());
  }

  get ended(): boolean {
    return this.done;
  }

  private async read(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of stream) {
        buffer += decoder.decode(chunk, { stream: true });
        let split: number;
        while ((split = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const parsed = parseFrame(frame);
          if (parsed) this.events.push(parsed);
          this.waiters.splice(0).forEach((w) => w());
        }
      }
    } catch {
      /* aborted */
    } finally {
      this.done = true;
      this.waiters.splice(0).forEach((w) => w());
    }
  }

  /** The first event (not yet consumed by an earlier wait) matching the test, or a failure after the timeout. */
  async wait(match: (e: SseEvent) => boolean, timeoutMs = 5_000): Promise<SseEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.events.find(match);
      if (found) return found;
      if (this.done) throw new Error("the stream ended while waiting for an event");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`no matching event within ${timeoutMs} ms; saw: ${this.events.map((e) => e.event).join(", ")}`);
      await Promise.race([new Promise<void>((r) => this.waiters.push(r)), sleep(left)]);
    }
  }

  close(): void {
    this.controller.abort();
  }
}

function parseFrame(frame: string): SseEvent | null {
  let event = "message";
  let id: string | undefined;
  const data: string[] = [];
  let sawField = false;
  for (const line of frame.split("\n")) {
    if (line.startsWith(":")) return { event: "comment", data: line.slice(1).trim() };
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
      sawField = true;
    } else if (line.startsWith("id:")) {
      id = line.slice(3).trim();
      sawField = true;
    } else if (line.startsWith("data:")) {
      data.push(line.slice(5).trim());
      sawField = true;
    } else if (line.startsWith("retry:")) {
      sawField = true;
    }
  }
  return sawField && (data.length || event !== "message") ? { ...(id ? { id } : {}), event, data: data.join("\n") } : null;
}

let infra: TestInfra;
let container: Container;
let server: Server;
let base: string;
let pool: pg.Pool;
let hub: SseHub;
let accountId: number;
let cookie: string;
let otherCookie: string;
const fln = new FakeFreelancer();
const log = captureLogger("debug");

let nextId = 44_000_000;
async function matchProject(opts: { project?: Partial<RawProjectOptions> } = {}): Promise<{ freelancerId: number; projectId: number }> {
  const id = nextId++;
  fln.searchResults.unshift(rawProject({ id, time_submitted: secondsAgo(60), ...opts.project }));
  fln.details.set(id, rawDetails(id, {}));
  fln.bidInfo.set(id, { minimum_bid: 250, maximum_bid: 750, default_bid: { amount: 500, period: 7 } });
  clock.ms += 15_000;
  await container.services.ingest.pollOnce();
  const row = (await pool.query<{ project_id: string }>("SELECT project_id FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1", [id])).rows[0];
  return { freelancerId: id, projectId: Number(row!.project_id) };
}

async function login(email: string): Promise<string> {
  const res = await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

const stream = (query = "", c = cookie) => SseClient.open(`${base}/api/v1/events${query}`, c);
const subscribers = async () => Number((await container.redis.pubsub("NUMSUB", "bp:events:user:1")) [1]);
const settle = async (check: () => boolean | Promise<boolean>, ms = 3_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(50);
  }
  return false;
};

beforeAll(async () => {
  infra = await startInfra();
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  fln.addToken(TOKEN_A, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  container = createContainer({ ...infra.env, BID_MAX_SIMILARITY: 1 }, "test", { logger: log.logger, readers: fln.factory, now: () => new Date(clock.ms), rng: seededRng(3) });
  // A fast heartbeat, so a test does not have to wait 25 seconds to see one.
  hub = new SseHub(container.services.notifications, 150);
  container.sse = hub;
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 3 });

  const s = container.services;
  const userId = (await s.users.create({ email: "admin@example.com", password: PASSWORD, role: "admin" })).id;
  await s.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" });
  accountId = (await s.accounts.connect(userId, { token: TOKEN_A, label: "A" })).id;
  const categories = await s.templates.createDefaultCategories(accountId);
  await s.templates.createTemplate(accountId, { categoryId: categories[0]!.id, skillIds: [3, 9], content: "Hello {{owner_first_name}}, I read your project {{project_title}} with care and I would like to help you with it." });
  await s.templates.createTemplate(accountId, { categoryId: categories[1]!.id, skillIds: [3, 9], content: "I have built many solutions using {{matching_job_skills}} and I can start work right away if you are ready." });
  await s.templates.createTemplate(accountId, { categoryId: categories[4]!.id, skillIds: [3, 9], content: "Let us discuss the details so I can confirm the price and the schedule. Best regards." });

  server = createApp(container, buildApiRouter(container)).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cookie = await login("admin@example.com");
  otherCookie = await login("other@example.com");
}, 240_000);

afterAll(async () => {
  hub.closeAll();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

describe("connecting", () => {
  it("needs a login, and answers an ordinary JSON error rather than a stream", async () => {
    const res = await SseClient.open(`${base}/api/v1/events`, "");
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });

  it("opens an event stream, says it is ready, and does not let proxies buffer or cache it", async () => {
    const s = await stream();
    try {
      expect(s.status).toBe(200);
      expect(s.headers.get("content-type")).toContain("text/event-stream");
      expect(s.headers.get("cache-control")).toContain("no-cache");
      expect(s.headers.get("x-accel-buffering")).toBe("no");
      const ready = await s.wait((e) => e.event === "ready");
      expect(JSON.parse(ready.data)).toMatchObject({ connected: true });
      expect(hub.open).toBe(1);
    } finally {
      s.close();
    }
    expect(await settle(() => hub.open === 0)).toBe(true);
  });

  it("rejects a malformed account filter", async () => {
    const res = await SseClient.open(`${base}/api/v1/events?accountId=abc`, cookie);
    expect(res.status).toBe(400);
  });
});

describe("a new matching project reaches the open page (PRD FR-132)", () => {
  it("announces the project with what the page needs to show it, cleaned of anything unsafe", async () => {
    const s = await stream();
    try {
      await s.wait((e) => e.event === "ready");
      const { freelancerId } = await matchProject({ project: { title: "Evil\u001b[31m title\nwith\tcontrol chars", jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }] } });
      const event = await s.wait((e) => e.event === "project.matched");
      const body = JSON.parse(event.data) as { type: string; accountId: number; project: Record<string, unknown> };
      expect(event.id).toBeTruthy();
      expect(body).toMatchObject({ type: "project.matched", accountId });
      expect(body.project).toMatchObject({
        freelancerProjectId: freelancerId,
        type: "fixed",
        currency: "USD",
        budget: { min: 250, max: 750 },
        skills: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }],
        clientCountry: "US",
        clientCountryName: "United States",
        clientCity: "Somewhere",
        link: "https://www.freelancer.com/projects/category/slug",
        language: "en",
        listing: { featured: false, sealed: false, nda: false, urgent: false, recruiter: false, ip: false, preferredOnly: false },
      });
      expect(body.project["title"]).toBe("Evil [31m title with control chars");
      expect(String(body.project["description"]).length).toBeLessThanOrEqual(600);
      // The client's city is sent on purpose (beside the flag); no name, no username, no raw payload.
      expect(JSON.stringify(body)).not.toMatch(/TOKEN|owner_info|username|display_name/i);
    } finally {
      s.close();
    }
  });

  it("is delivered to the account's owner only", async () => {
    const mine = await stream();
    const theirs = await stream("", otherCookie);
    try {
      await Promise.all([mine.wait((e) => e.event === "ready"), theirs.wait((e) => e.event === "ready")]);
      await matchProject();
      await mine.wait((e) => e.event === "project.matched");
      await sleep(600); // generous: an event meant for someone else would have arrived by now
      expect(theirs.events.filter((e) => e.event === "project.matched")).toHaveLength(0);
    } finally {
      mine.close();
      theirs.close();
    }
  });

  it("can be limited to one account with ?accountId=", async () => {
    const forThis = await stream(`?accountId=${accountId}`);
    const forAnother = await stream(`?accountId=${accountId + 1000}`);
    try {
      await Promise.all([forThis.wait((e) => e.event === "ready"), forAnother.wait((e) => e.event === "ready")]);
      await matchProject();
      await forThis.wait((e) => e.event === "project.matched");
      await sleep(600);
      expect(forAnother.events.filter((e) => e.event === "project.matched")).toHaveLength(0);
    } finally {
      forThis.close();
      forAnother.close();
    }
  });

  it("every open tab of the same user receives it", async () => {
    const [a, b] = await Promise.all([stream(), stream()]);
    try {
      await Promise.all([a.wait((e) => e.event === "ready"), b.wait((e) => e.event === "ready")]);
      await matchProject();
      await Promise.all([a.wait((e) => e.event === "project.matched"), b.wait((e) => e.event === "project.matched")]);
    } finally {
      a.close();
      b.close();
    }
  });
});

describe("a bid result reaches the open page", () => {
  it("tells the page when a manual bid was placed", async () => {
    const s = await stream();
    try {
      await s.wait((e) => e.event === "ready");
      const { projectId, freelancerId } = await matchProject();
      const res = await fetch(`${base}/api/v1/accounts/${accountId}/projects/${projectId}/bids`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" });
      expect(res.status).toBe(201);
      const event = await s.wait((e) => e.event === "bid.result");
      expect(JSON.parse(event.data)).toMatchObject({ type: "bid.result", accountId, freelancerProjectId: freelancerId, status: "simulated", source: "quick", amount: 500, currency: "USD" });
    } finally {
      s.close();
    }
  });
});

describe("keeping the connection healthy", () => {
  it("sends a heartbeat so proxies and browsers do not time the connection out", async () => {
    const s = await stream();
    try {
      await s.wait((e) => e.event === "ready");
      const beat = await s.wait((e) => e.event === "comment" && e.data === "heartbeat", 2_000);
      expect(beat.data).toBe("heartbeat");
    } finally {
      s.close();
    }
  });

  it(`allows ${MAX_STREAMS_PER_USER} streams per user, refuses the next with a clear error, and frees a slot when one closes`, async () => {
    const open: SseClient[] = [];
    try {
      for (let i = 0; i < MAX_STREAMS_PER_USER; i++) {
        const s = await stream();
        expect(s.status).toBe(200);
        await s.wait((e) => e.event === "ready");
        open.push(s);
      }
      const refused = await stream();
      expect(refused.status).toBe(429);
      expect(JSON.parse(refused.body).error.code).toBe("RATE_LIMITED");
      expect(refused.headers.get("retry-after")).toBe("5");
      // Another user is not affected by this user's streams.
      const other = await stream("", otherCookie);
      expect(other.status).toBe(200);
      other.close();

      open.shift()!.close();
      expect(await settle(() => hub.open < MAX_STREAMS_PER_USER)).toBe(true);
      const again = await stream();
      expect(again.status).toBe(200);
      open.push(again);
    } finally {
      open.forEach((s) => s.close());
    }
  });

  it("cleans up when a page goes away: no stream is left and Redis keeps no subscription", async () => {
    expect(await settle(() => hub.open === 0)).toBe(true);
    const s = await stream();
    await s.wait((e) => e.event === "ready");
    expect(hub.open).toBe(1);
    expect(await subscribers()).toBeGreaterThan(0);
    s.close();
    expect(await settle(() => hub.open === 0)).toBe(true);
    expect(await settle(async () => (await subscribers()) === 0)).toBe(true);
  });

  it("ends every stream at once when the process starts shutting down", async () => {
    const [a, b] = await Promise.all([stream(), stream("", otherCookie)]);
    await Promise.all([a.wait((e) => e.event === "ready"), b.wait((e) => e.event === "ready")]);
    hub.closeAll();
    expect(await settle(() => a.ended && b.ended)).toBe(true);
    expect(hub.open).toBe(0);
  });
});

describe("secrecy", () => {
  it("no token or password, and no project description, was written to the log", () => {
    const text = log.text();
    for (const secret of [TOKEN_A, PASSWORD, "A description written by a stranger"]) expect(text, secret).not.toContain(secret);
  });
});
