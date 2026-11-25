import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ScheduleRunSummary } from "../../src/modules/autobid/index.js";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const BASE = Date.parse("2026-11-24T12:00:00.000Z"); // a Tuesday, 12:00 UTC
const TUESDAY = 2;
const settle = () => new Promise((r) => setTimeout(r, 120));

const body = (over: object = {}) => ({ days: [TUESDAY], startTime: "12:00", timezone: "UTC", stopAfterHours: 9, stopAfterBids: 50, enabled: true, ...over });
const create = (over: object = {}) => w.api.post(`${A()}/autobid/schedules`).send(body(over));
const schedules = async () => (await w.api.get(`${A()}/autobid/schedules`)).body.data as { id: number; description: string; lastFiredOn: string | null; enabled: boolean; startTime: string }[];
const autobid = async () => (await w.api.get(`${A()}/autobid`)).body.data as { enabled: boolean; timeLimitMinutes: number | null; bidsLimit: number | null; bidsPlaced: number; stoppedReason: string | null };

/** One pass, as the ops worker does it: the accounts that can bid right now are the ones schedules may start. */
const run = async (): Promise<ScheduleRunSummary> => {
  const s = w.container.services;
  const usable = new Map((await s.accounts.listActive()).map((a) => [a.id, a]));
  return s.autobid.runDueSchedules(usable);
};
const audit = async (action: string) => Number((await w.pool.query("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = $2", [w.accountId, action])).rows[0].n);

beforeAll(async () => {
  w = await startWorld({}, 48_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(async () => {
  w.clock.ms = BASE;
  // Each test counts the schedule entries it caused itself.
  await w.pool.query("DELETE FROM audit_log WHERE account_id = $1 AND action LIKE 'autobid.scheduled%'", [w.accountId]);
  await w.api.put(`${A()}/autobid`).send({ enabled: false });
  for (const s of await schedules()) await w.api.delete(`${A()}/autobid/schedules/${s.id}`);
  await w.api.patch(`/api/v1/accounts/${w.accountId}`).send({ status: "active" });
});

describe("managing schedules", () => {
  it("creates, lists, changes and deletes a schedule, and describes it in words", async () => {
    const made = await create({ days: [5, 1, 3], startTime: "07:00", timezone: "Asia/Karachi" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.data).toMatchObject({ days: [1, 3, 5], startTime: "07:00", timezone: "Asia/Karachi", stopAfterHours: 9, stopAfterBids: 50, enabled: true, lastFiredOn: null, description: "Mon, Wed and Fri at 07:00 (Asia/Karachi)" });
    const id = made.body.data.id as number;

    const changed = await w.api.put(`${A()}/autobid/schedules/${id}`).send(body({ days: [0], startTime: "21:30", stopAfterHours: null, stopAfterBids: null, enabled: false }));
    expect(changed.body.data).toMatchObject({ id, days: [0], startTime: "21:30", stopAfterHours: null, stopAfterBids: null, enabled: false });
    expect((await schedules()).map((s) => s.id)).toEqual([id]);

    expect((await w.api.delete(`${A()}/autobid/schedules/${id}`)).body.data).toEqual({ deleted: true });
    expect(await schedules()).toEqual([]);
  });

  it("lists them by start time", async () => {
    await create({ startTime: "18:00" });
    await create({ startTime: "06:30" });
    expect((await schedules()).map((s) => s.startTime)).toEqual(["06:30", "18:00"]);
  });

  it("rejects what cannot be a schedule", async () => {
    for (const bad of [{ days: [] }, { days: [8] }, { startTime: "25:00" }, { timezone: "Mars/Olympus" }, { stopAfterHours: 0 }, { stopAfterBids: -5 }]) {
      expect((await create(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await schedules()).toEqual([]);
  });

  it("answers 404 for a schedule that is not there, and keeps one account's schedules from another's", async () => {
    expect((await w.api.put(`${A()}/autobid/schedules/999999`).send(body())).status).toBe(404);
    expect((await w.api.delete(`${A()}/autobid/schedules/999999`)).status).toBe(404);
    const mine = (await create()).body.data.id as number;
    const other = await w.addSecondUser();
    const theirs = `/api/v1/accounts/${other.accountId}/autobid/schedules`;
    expect((await other.agent.get(theirs)).body.data).toEqual([]);
    expect((await other.agent.delete(`${theirs}/${mine}`)).status).toBe(404); // not found on their account, though the id exists
    expect((await other.agent.get(`${A()}/autobid/schedules`)).status).toBe(404);
    expect((await w.anonymous().get(`${A()}/autobid/schedules`)).status).toBe(401);
    expect(await schedules()).toHaveLength(1);
  });

  it("allows at most fifty to an account", async () => {
    for (let i = 0; i < 50; i++) expect((await create({ startTime: `${String(i % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}` })).status).toBe(201);
    const res = await create();
    expect(res.status).toBe(412);
    expect(res.body.error.details.code).toBe("TOO_MANY_SCHEDULES");
  });

  it("is written to the activity log without any of the settings' contents", async () => {
    const id = (await create()).body.data.id as number;
    await w.api.put(`${A()}/autobid/schedules/${id}`).send(body({ startTime: "13:00" }));
    await w.api.delete(`${A()}/autobid/schedules/${id}`);
    await settle();
    const res = await w.api.get(`${A()}/activity?month=${new Date().toISOString().slice(0, 7)}&limit=100`);
    const messages = (res.body.data as { message: string }[]).map((i) => i.message);
    expect(messages).toEqual(expect.arrayContaining(["Autobid schedule added", "Autobid schedule changed", "Autobid schedule deleted"]));
  });
});

describe("starting autobidding on schedule", () => {
  it("starts it with the schedule's own limits when the time comes, and writes down that it did", async () => {
    await create();
    const summary = await run();
    expect(summary).toEqual({ started: 1, skipped: 0, waiting: 0, startedElsewhere: 0 });
    expect(await autobid()).toMatchObject({ enabled: true, timeLimitMinutes: 9 * 60, bidsLimit: 50, bidsPlaced: 0, stoppedReason: null });
    expect((await schedules())[0]?.lastFiredOn).toBe("2026-11-24");
    expect(await audit("autobid.scheduled_started")).toBe(1);
    await settle();
    const log = (await w.api.get(`${A()}/activity?month=${new Date().toISOString().slice(0, 7)}&importance=important&limit=100`)).body.data as { message: string }[];
    expect(log.map((i) => i.message)).toContain("Scheduled auto bidding turned on. Stops after 9 hours or 50 bids, whichever happens first");
  });

  it("starts without limits when the schedule has none", async () => {
    await create({ stopAfterHours: null, stopAfterBids: null });
    expect((await run()).started).toBe(1);
    expect(await autobid()).toMatchObject({ enabled: true, timeLimitMinutes: null, bidsLimit: null });
  });

  it("starts only once a day, however many times it is noticed", async () => {
    await create();
    expect((await run()).started).toBe(1);
    await w.api.put(`${A()}/autobid`).send({ enabled: false });
    w.clock.ms = BASE + 10 * 60_000; // ten minutes later, still inside the window
    expect(await run()).toEqual({ started: 0, skipped: 0, waiting: 0, startedElsewhere: 0 });
    expect((await autobid()).enabled).toBe(false);
    expect(await audit("autobid.scheduled_started")).toBe(1);
  });

  it("starts again the next week", async () => {
    await create();
    await run();
    await w.api.put(`${A()}/autobid`).send({ enabled: false });
    w.clock.ms = BASE + 7 * 86_400_000;
    expect((await run()).started).toBe(1);
  });

  it("starts exactly once when several workers notice it at the same moment", async () => {
    await create();
    const totals = await Promise.all(Array.from({ length: 6 }, () => run()));
    // One run starts it. A run that arrives after that sees it already started; one that arrives at the same moment loses the claim.
    expect(totals.reduce((n, t) => n + t.started, 0)).toBe(1);
    expect(totals.reduce((n, t) => n + t.skipped, 0)).toBe(0);
    expect(await audit("autobid.scheduled_started")).toBe(1);
  });

  it("does not start before its time, after the catch-up window, or on another day", async () => {
    await create();
    w.clock.ms = BASE - 60_000;
    expect((await run()).started).toBe(0);
    w.clock.ms = BASE + 31 * 60_000;
    expect((await run()).started).toBe(0);
    w.clock.ms = BASE + 86_400_000; // Wednesday
    expect((await run()).started).toBe(0);
    expect((await autobid()).enabled).toBe(false);
    w.clock.ms = BASE + 30 * 60_000; // exactly at the end of the window
    expect((await run()).started).toBe(1);
  });

  it("reads the start time in the schedule's own zone", async () => {
    await create({ startTime: "17:00", timezone: "Asia/Karachi" }); // 12:00 UTC is 17:00 there
    expect((await run()).started).toBe(1);
  });

  it("does not take over autobidding that is already running, and says it left it alone", async () => {
    await w.api.put(`${A()}/autobid`).send({ enabled: true, bidsLimit: 7 });
    await create();
    expect(await run()).toEqual({ started: 0, skipped: 1, waiting: 0, startedElsewhere: 0 });
    expect(await autobid()).toMatchObject({ enabled: true, bidsLimit: 7 }); // untouched: not the schedule's 50
    expect(await audit("autobid.scheduled_skipped")).toBe(1);
    expect(await audit("autobid.scheduled_started")).toBe(0);
  });

  it("waits for an account that cannot bid right now, without using up the day, and starts it when it can", async () => {
    await create();
    await w.api.patch(A()).send({ status: "paused" });
    expect(await run()).toEqual({ started: 0, skipped: 0, waiting: 1, startedElsewhere: 0 });
    expect((await schedules())[0]?.lastFiredOn).toBeNull();
    expect((await autobid()).enabled).toBe(false);

    await w.api.patch(A()).send({ status: "active" });
    w.clock.ms = BASE + 5 * 60_000;
    expect((await run()).started).toBe(1);
  });

  it("does nothing for a switched-off schedule", async () => {
    await create({ enabled: false });
    expect(await run()).toEqual({ started: 0, skipped: 0, waiting: 0, startedElsewhere: 0 });
    expect((await autobid()).enabled).toBe(false);
  });

  it("lets a changed schedule start again today if its new time has not been reached", async () => {
    const id = (await create()).body.data.id as number;
    await run();
    await w.api.put(`${A()}/autobid`).send({ enabled: false });
    await w.api.put(`${A()}/autobid/schedules/${id}`).send(body({ startTime: "12:20" }));
    expect((await schedules())[0]?.lastFiredOn).toBeNull();
    w.clock.ms = BASE + 20 * 60_000;
    expect((await run()).started).toBe(1);
  });

  it("only ever starts the account the schedule belongs to", async () => {
    const other = await w.addSecondUser();
    await create();
    await run();
    const theirs = (await other.agent.get(`/api/v1/accounts/${other.accountId}/autobid`)).body.data as { enabled: boolean };
    expect(theirs.enabled).toBe(false);
  });
});
