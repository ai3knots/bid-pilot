import { EventEmitter } from "node:events";
import type { Response } from "express";
import { describe, expect, it } from "vitest";
import { MAX_STREAMS_PER_USER, SseHub, type NotificationEvent, type NotificationService } from "../../src/modules/notifications/index.js";
import { RateLimitedError } from "../../src/shared/errors/appError.js";

const matched = (accountId: number, title = "A project"): NotificationEvent => ({
  type: "project.matched",
  accountId,
  project: { id: 1, freelancerProjectId: 10, title, description: "", type: "fixed", currency: "USD", budget: { min: 1, max: 2 }, skills: [], postedAt: "2026-11-24T12:00:00.000Z", clientCountry: "US", clientCountryName: "United States", clientCity: null, link: null, language: "en", listing: { featured: false, sealed: false, nda: false, urgent: false, recruiter: false, ip: false, preferredOnly: false } },
});

/** A response with just enough behaviour to watch what the hub writes and when. */
function fakeResponse() {
  const written: string[] = [];
  const res = new EventEmitter() as EventEmitter & { writableLength: number; writableEnded: boolean; socket: { setNoDelay(): void }; headersSent: boolean; headers: Record<string, string> };
  res.writableLength = 0;
  res.writableEnded = false;
  res.headersSent = false;
  res.headers = {};
  res.socket = { setNoDelay: () => undefined };
  Object.assign(res, {
    writeHead: (_status: number, headers: Record<string, string>) => {
      res.headersSent = true;
      res.headers = headers;
    },
    write: (chunk: string) => {
      written.push(chunk);
      return true;
    },
    end: () => {
      res.writableEnded = true;
      res.emit("close");
    },
  });
  return { res: res as unknown as Response, emitter: res, written, events: () => written.filter((w) => w.includes("event:")).map((w) => /event: (\S+)/.exec(w)?.[1] ?? "") };
}

/** A notification source whose subscribe step the test controls. */
function fakeNotifications() {
  const handlers = new Map<number, ((e: NotificationEvent) => void)[]>();
  const unsubscribed: number[] = [];
  let beforeResolve: ((handler: (e: NotificationEvent) => void) => void) | undefined;
  let gate: Promise<void> | undefined;
  let failWith: Error | undefined;
  const service = {
    subscribe: async (userId: number, handler: (e: NotificationEvent) => void) => {
      if (failWith) throw failWith;
      beforeResolve?.(handler); // an event that arrives while the subscription is still being set up
      await gate;
      handlers.set(userId, [...(handlers.get(userId) ?? []), handler]);
      return () => {
        unsubscribed.push(userId);
        return Promise.resolve();
      };
    },
  } as unknown as NotificationService;
  return {
    service,
    emit: (userId: number, e: NotificationEvent) => (handlers.get(userId) ?? []).forEach((h) => h(e)),
    unsubscribed,
    duringSubscribe: (fn: (handler: (e: NotificationEvent) => void) => void) => (beforeResolve = fn),
    holdSubscribe: () => {
      let release!: () => void;
      gate = new Promise<void>((r) => (release = r));
      return () => release();
    },
    failSubscribe: (e: Error) => (failWith = e),
  };
}

const connect = (hub: SseHub, userId: number, res: Response, only?: { accountId?: number }) => hub.connect(userId, res, only);

describe("SseHub", () => {
  it("answers as an event stream and says ready", async () => {
    const hub = new SseHub(fakeNotifications().service);
    const r = fakeResponse();
    await connect(hub, 1, r.res);
    expect((r.emitter as unknown as { headers: Record<string, string> }).headers).toMatchObject({ "Content-Type": expect.stringContaining("text/event-stream") as string, "Cache-Control": expect.stringContaining("no-cache") as string, "X-Accel-Buffering": "no" });
    expect(r.events()).toEqual(["ready"]);
    expect(r.written[0]).toBe("retry: 5000\n\n");
    expect(hub.open).toBe(1);
  });

  it("an event that arrives while the subscription is being set up is delivered right after ready, never lost and never before it", async () => {
    const n = fakeNotifications();
    n.duringSubscribe((handler) => handler(matched(1, "arrived early")));
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    await connect(hub, 1, r.res);
    expect(r.events()).toEqual(["ready", "project.matched"]);
    expect(r.written.join("")).toContain("arrived early");
  });

  it("starts nothing and writes nothing when the subscription fails, so the caller can send an ordinary error", async () => {
    const n = fakeNotifications();
    n.failSubscribe(new Error("redis is down"));
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    await expect(connect(hub, 1, r.res)).rejects.toThrow("redis is down");
    expect(r.written).toEqual([]);
    expect(r.emitter.headersSent).toBe(false);
    expect(hub.open).toBe(0);
  });

  it("a stream counts against the cap as soon as it is accepted, even before its subscription completes", async () => {
    const n = fakeNotifications();
    const release = n.holdSubscribe();
    const hub = new SseHub(n.service);
    const pending = Array.from({ length: MAX_STREAMS_PER_USER }, () => connect(hub, 1, fakeResponse().res));
    await expect(connect(hub, 1, fakeResponse().res)).rejects.toBeInstanceOf(RateLimitedError); // the cap already counts the five still connecting
    const anotherUser = connect(hub, 2, fakeResponse().res); // a different user is not limited by this user's streams
    release();
    await Promise.all([...pending, anotherUser]);
    expect(hub.open).toBe(MAX_STREAMS_PER_USER + 1);
  });

  it("releases the stream and its subscription when the client goes away", async () => {
    const n = fakeNotifications();
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    await connect(hub, 7, r.res);
    r.emitter.emit("close");
    expect(hub.open).toBe(0);
    expect(n.unsubscribed).toEqual([7]);
    r.emitter.emit("close"); // a second close changes nothing
    expect(n.unsubscribed).toEqual([7]);
  });

  it("closeAll during a subscription ends that connection too, instead of leaving it open", async () => {
    const n = fakeNotifications();
    const release = n.holdSubscribe();
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    const connecting = connect(hub, 1, r.res);
    hub.closeAll(); // shutdown begins while the subscription is in flight
    release();
    await connecting;
    expect(hub.open).toBe(0);
    expect(r.written).toEqual([]); // it never started writing
    expect(n.unsubscribed).toEqual([1]); // and the subscription it made was released
  });

  it("delivers only events for the account it was limited to, and each user only their own", async () => {
    const n = fakeNotifications();
    const hub = new SseHub(n.service);
    const limited = fakeResponse();
    const everything = fakeResponse();
    await connect(hub, 1, limited.res, { accountId: 5 });
    await connect(hub, 1, everything.res);
    n.emit(1, matched(5, "for five"));
    n.emit(1, matched(6, "for six"));
    expect(limited.written.join("")).toContain("for five");
    expect(limited.written.join("")).not.toContain("for six");
    expect(everything.written.join("")).toContain("for six");
  });

  it("drops a client that cannot keep up instead of buffering for it without limit", async () => {
    const n = fakeNotifications();
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    await connect(hub, 1, r.res);
    r.emitter.writableLength = 5_000_000;
    n.emit(1, matched(1));
    expect(hub.open).toBe(0);
  });

  it("gives every event an increasing id", async () => {
    const n = fakeNotifications();
    const hub = new SseHub(n.service);
    const r = fakeResponse();
    await connect(hub, 1, r.res);
    n.emit(1, matched(1));
    n.emit(1, matched(1));
    const ids = r.written.map((w) => /id: (\d+)/.exec(w)?.[1]).filter(Boolean).map(Number);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
