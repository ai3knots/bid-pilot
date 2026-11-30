import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RecordingBidGateway } from "../../src/infra/freelancer/bidGateway.js";
import { startWorld, type World } from "../helpers/world.js";

const gateway = new RecordingBidGateway();
let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const settings = () => w.api.get(`${A()}/bids/settings`);
const setSealed = (sealedBids: boolean) => w.api.put(`${A()}/bids/settings`).send({ sealedBids });
const bidRow = (freelancerId: number) => one<{ status: string; sealed: boolean }>("SELECT status, sealed FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [w.accountId, freelancerId]);
const processJob = (job: { accountId: number; projectId: number; evaluationId: number }) => w.container.bidding!.orchestrator.process(job);

async function autobidJob(m: { projectId: number }) {
  const row = await one<{ id: string }>("SELECT e.id FROM project_evaluations e WHERE e.project_id = $1 AND e.account_id = $2", [m.projectId, w.accountId]);
  return { accountId: w.accountId, projectId: m.projectId, evaluationId: Number(row.id) };
}

beforeAll(async () => {
  w = await startWorld({ gateway, bidding: true }, 48_000_000);
  await w.container.services.accounts.update(w.userId, w.accountId, { executionMode: "auto" });
  await w.container.services.autobid.update(w.userId, { id: w.accountId, status: "active", executionMode: "auto" } as never, { enabled: true, delaySeconds: 0, intervalSeconds: 0, bidsLimit: null, timeLimitMinutes: null });
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(async () => {
  gateway.recorded.length = 0;
  await setSealed(false);
  await w.container.redis.del(`bp:bid:slot:${w.accountId}`);
});

describe("the Sealed Bids setting", () => {
  it("starts off, can be turned on and off, and is audited each time", async () => {
    await w.pool.query("DELETE FROM bid_settings WHERE account_id = $1", [w.accountId]);
    expect((await settings()).body.data).toEqual({ sealedBids: false, aiOnly: false });

    const on = await setSealed(true);
    expect(on.status).toBe(200);
    expect(on.body.data).toEqual({ sealedBids: true, aiOnly: false });
    expect((await settings()).body.data).toEqual({ sealedBids: true, aiOnly: false });
    const off = await setSealed(false);
    expect(off.body.data).toEqual({ sealedBids: false, aiOnly: false });

    const audit = await w.pool.query("SELECT details FROM audit_log WHERE account_id = $1 AND action = 'bid_settings.updated' ORDER BY id DESC LIMIT 2", [w.accountId]);
    expect(audit.rows.map((r) => r.details)).toEqual([{ sealedBids: false }, { sealedBids: true }]);
  });

  it("AI-only is changed on its own, leaves Sealed Bids alone, and is audited with just what changed", async () => {
    await setSealed(true);
    const on = await w.api.put(`${A()}/bids/settings`).send({ aiOnly: true });
    expect(on.body.data).toEqual({ sealedBids: true, aiOnly: true });
    const off = await w.api.put(`${A()}/bids/settings`).send({ aiOnly: false, sealedBids: false });
    expect(off.body.data).toEqual({ sealedBids: false, aiOnly: false });
    const audit = await w.pool.query("SELECT details FROM audit_log WHERE account_id = $1 AND action = 'bid_settings.updated' ORDER BY id DESC LIMIT 2", [w.accountId]);
    expect(audit.rows.map((r) => r.details)).toEqual([{ aiOnly: false, sealedBids: false }, { aiOnly: true }]);
  });

  it("must be sent a boolean, and needs a session", async () => {
    expect((await w.api.put(`${A()}/bids/settings`).send({ sealedBids: "yes" })).status).toBe(400);
    expect((await w.api.put(`${A()}/bids/settings`).send({})).status).toBe(400);
    expect((await w.api.put(`${A()}/bids/settings`).send({ aiOnly: 1 })).status).toBe(400);
    expect((await w.api.put(`${A()}/bids/settings`).send({ sealedBids: true, other: 1 })).status).toBe(400);
    expect((await w.anonymous().get(`${A()}/bids/settings`)).status).toBe(401);
  });

  it("is private to the account: another person's account answers 404", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.get(`${A()}/bids/settings`)).status).toBe(404);
    expect((await other.agent.put(`${A()}/bids/settings`).send({ sealedBids: true })).status).toBe(404);
    // ...and their own account is unaffected by ours.
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/bids/settings`)).body.data).toEqual({ sealedBids: false, aiOnly: false });
  });
});

describe("sealed bids reach Freelancer only when the setting is on", () => {
  it("manual bid, setting off: not sealed", async () => {
    const m = await w.match();
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(res.status).toBe(201);
    expect(gateway.recorded.at(-1)?.bid.sealed ?? false).toBe(false);
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", sealed: false });
    expect(res.body.data.bid.sealed).toBe(false);
  });

  it("manual bid, setting on: sent sealed, and the bid says so", async () => {
    await setSealed(true);
    const m = await w.match();
    const shown = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({});
    expect(shown.body.data.sealed).toBe(true);
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(res.status).toBe(201);
    expect(gateway.recorded.at(-1)?.bid.sealed).toBe(true);
    expect(await bidRow(m.freelancerId)).toMatchObject({ sealed: true });
    expect(res.body.data.bid.sealed).toBe(true);
  });

  it("a Customize bid with the person's own text follows the setting too", async () => {
    await setSealed(true);
    const m = await w.match();
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({ text: "Hello, I can build this for you and I have done similar work before.", amount: 400, periodDays: 5 });
    expect(res.status).toBe(201);
    expect(gateway.recorded.at(-1)?.bid.sealed).toBe(true);
  });

  it("autobid, setting off: not sealed", async () => {
    const m = await w.match();
    expect(await processJob(await autobidJob(m))).toEqual({ done: true });
    expect(gateway.recorded).toHaveLength(1);
    expect(gateway.recorded[0]?.bid.sealed ?? false).toBe(false);
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", sealed: false });
  });

  it("autobid, setting on: sealed", async () => {
    await setSealed(true);
    const m = await w.match();
    await processJob(await autobidJob(m));
    expect(gateway.recorded).toHaveLength(1);
    expect(gateway.recorded[0]?.bid.sealed).toBe(true);
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", sealed: true });
  });

  it("autobid reads the setting when it bids, not when the project was matched: a change during the delay applies", async () => {
    await setSealed(true);
    const m = await w.match(); // matched (and, in real life, queued) while the setting was on
    const job = await autobidJob(m);
    await setSealed(false); // turned off before the delayed job runs
    await processJob(job);
    expect(gateway.recorded[0]?.bid.sealed ?? false).toBe(false);
    expect(await bidRow(m.freelancerId)).toMatchObject({ sealed: false });
  });
});
