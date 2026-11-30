// The bid history as a person uses it: narrowed by what became of the bid, who made it and a search; counted per state; read in
// full with the reason a bid failed; and exported with the same narrowing. Rows are written straight into the table.
import { strFromU8, unzipSync } from "fflate";
import type { Response } from "superagent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
let n = 0;

interface Seed {
  title: string;
  at?: string;
  status?: "pending" | "placed" | "simulated" | "failed";
  source?: "autobid" | "quick" | "custom_ui" | "external";
  kind?: "ai" | "basic";
  amount?: number;
  currency?: string;
  sealed?: boolean;
  errorCode?: string | null;
  vanished?: boolean;
  withdrawn?: boolean;
  priceSource?: string | null;
  skill?: [number, string] | null;
  profile?: [number, string] | null;
  aiFallback?: string | null;
  accountId?: number;
  projectId?: number;
}

async function seed(b: Seed): Promise<number> {
  const at = b.at ?? "2026-10-10T10:00:00Z";
  const res = await w.pool.query<{ id: string }>(
    `INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, error_code, sealed,
                       freelancer_bid_id, placed_at, created_at, vanished_at, withdrawn_at, price_source, skill_id, skill_name, freelancer_profile_id, profile_name, ai_fallback)
     VALUES ($1, $2::bigint, $3, $4::timestamptz - interval '2 minutes', $5, $6, $7, $8, 7, 'the proposal', $9, $10, $11,
             CASE WHEN $9::text = 'placed' THEN $2::bigint END, CASE WHEN $9::text = 'placed' THEN $4::timestamptz END, $4::timestamptz,
             CASE WHEN $12 THEN $4::timestamptz END, CASE WHEN $13 THEN $4::timestamptz END, $14, $15, $16, $17, $18, $19)
     RETURNING id`,
    [
      b.accountId ?? w.accountId,
      b.projectId ?? 61_000_000 + n++,
      b.title,
      at,
      b.currency ?? "USD",
      b.source ?? "quick",
      b.kind ?? "basic",
      b.amount ?? 100,
      b.status ?? "placed",
      b.errorCode ?? null,
      b.sealed ?? false,
      b.vanished ?? false,
      b.withdrawn ?? false,
      b.priceSource ?? null,
      b.skill?.[0] ?? null,
      b.skill?.[1] ?? null,
      b.profile?.[0] ?? null,
      b.profile?.[1] ?? null,
      b.aiFallback ?? null,
    ],
  );
  return Number(res.rows[0]!.id);
}

const A = () => `/api/v1/accounts/${w.accountId}`;
const get = (path: string) => w.api.get(`${A()}${path}`);
const RANGE = "from=2026-10-01&to=2026-10-31&tz=UTC";
const titles = (res: { body: { data: { title: string }[] } }) => res.body.data.map((b) => b.title).sort();

const binary = (res: Response, cb: (error: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};
const download = (query: string) => w.api.get(`${A()}/bids/export?${query}`).buffer(true).parse(binary);
const everything = (bytes: Buffer): string => Object.values(unzipSync(new Uint8Array(bytes))).map((v) => strFromU8(v)).join("\n");
const rows = (bytes: Buffer): number => (strFromU8(unzipSync(new Uint8Array(bytes))["xl/worksheets/sheet1.xml"]!).match(/<row /g) ?? []).length - 1;

beforeAll(async () => {
  w = await startWorld({}, 46_000_000);
  await seed({ title: "Alpha shop", at: "2026-10-10T10:00:00Z", status: "placed", source: "autobid", kind: "ai", amount: 200, sealed: true, priceSource: "skill_rule", skill: [3, "PHP"], profile: [9, "Web developer"] });
  await seed({ title: "Beta store", at: "2026-10-10T11:00:00Z", status: "placed", source: "quick", amount: 100, priceSource: "formula", aiFallback: "AI_UNAVAILABLE" });
  await seed({ title: "Gamma site", at: "2026-10-10T12:00:00Z", status: "placed", source: "custom_ui", amount: 300, priceSource: "manual" });
  await seed({ title: "Delta app", at: "2026-10-10T13:00:00Z", status: "placed", source: "autobid", vanished: true, projectId: 61_999_001 });
  await seed({ title: "Epsilon bot", at: "2026-10-10T14:00:00Z", status: "placed", source: "external", withdrawn: true });
  await seed({ title: "Zeta 100% real_deal", at: "2026-10-10T15:00:00Z", status: "simulated", source: "autobid", amount: 50 });
  await seed({ title: "Eta failed", at: "2026-10-10T16:00:00Z", status: "failed", source: "autobid", errorCode: "PREFERRED_ONLY" });
  await seed({ title: "Odd refusal", at: "2026-10-10T17:00:00Z", status: "failed", source: "quick", errorCode: "UNRECOGNISED:400:ProjectExceptionCodes.NEW_THING" });
  await seed({ title: "Iota pending", at: "2026-10-10T18:00:00Z", status: "pending", source: "autobid" });
  await seed({ title: "Kappa euro", at: "2026-10-11T10:00:00Z", status: "placed", source: "quick", currency: "EUR", amount: 90 });
  await seed({ title: "Outside the range", at: "2026-09-01T10:00:00Z", status: "placed" });
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("narrowing the history", () => {
  it("shows every state when none is chosen, and names each row's state", async () => {
    const res = await get(`/bids?${RANGE}&limit=50`);
    expect(res.body.meta.total).toBe(10);
    const state = Object.fromEntries(res.body.data.map((b: { title: string; state: string }) => [b.title, b.state]));
    expect(state).toMatchObject({ "Alpha shop": "placed", "Delta app": "vanished", "Epsilon bot": "withdrawn", "Zeta 100% real_deal": "simulated", "Eta failed": "failed", "Iota pending": "pending" });
  });

  it("keeps a vanished or withdrawn bid out of 'placed', and finds it under its own state", async () => {
    expect(titles(await get(`/bids?${RANGE}&status=placed`))).toEqual(["Alpha shop", "Beta store", "Gamma site", "Kappa euro"]);
    expect(titles(await get(`/bids?${RANGE}&status=vanished`))).toEqual(["Delta app"]);
    expect(titles(await get(`/bids?${RANGE}&status=withdrawn`))).toEqual(["Epsilon bot"]);
    expect(titles(await get(`/bids?${RANGE}&status=simulated`))).toEqual(["Zeta 100% real_deal"]);
    expect(titles(await get(`/bids?${RANGE}&status=failed`))).toEqual(["Eta failed", "Odd refusal"]);
    expect(titles(await get(`/bids?${RANGE}&status=pending`))).toEqual(["Iota pending"]);
  });

  it("separates autobid, a person using BidPilot and a bid placed on freelancer.com", async () => {
    expect(titles(await get(`/bids?${RANGE}&mode=auto`))).toEqual(["Alpha shop", "Delta app", "Eta failed", "Iota pending", "Zeta 100% real_deal"]);
    expect(titles(await get(`/bids?${RANGE}&mode=manual`))).toEqual(["Beta store", "Gamma site", "Kappa euro", "Odd refusal"]);
    expect(titles(await get(`/bids?${RANGE}&mode=external`))).toEqual(["Epsilon bot"]);
  });

  it("searches the title without caring about case, and treats % and _ as ordinary characters", async () => {
    expect(titles(await get(`/bids?${RANGE}&q=ALPHA`))).toEqual(["Alpha shop"]);
    expect(titles(await get(`/bids?${RANGE}&q=${encodeURIComponent("100%")}`))).toEqual(["Zeta 100% real_deal"]);
    expect(titles(await get(`/bids?${RANGE}&q=${encodeURIComponent("real_d")}`))).toEqual(["Zeta 100% real_deal"]);
    expect(titles(await get(`/bids?${RANGE}&q=${encodeURIComponent("%")}`))).toEqual(["Zeta 100% real_deal"]); // a bare % is not "everything"
    expect(titles(await get(`/bids?${RANGE}&q=${encodeURIComponent("_")}`))).toEqual(["Zeta 100% real_deal"]);
    expect((await get(`/bids?${RANGE}&q=nothing-like-this`)).body.data).toEqual([]);
  });

  it("finds a bid by its Freelancer project number", async () => {
    expect(titles(await get(`/bids?${RANGE}&q=61999001`))).toEqual(["Delta app"]);
  });

  it("combines the filters, and the total and the pages follow them", async () => {
    const both = await get(`/bids?${RANGE}&mode=auto&status=failed`);
    expect(titles(both)).toEqual(["Eta failed"]);
    expect(both.body.meta.total).toBe(1);
    const first = await get(`/bids?${RANGE}&mode=manual&limit=2`);
    expect(first.body.meta.total).toBe(4);
    const second = await get(`/bids?${RANGE}&mode=manual&limit=2&cursor=${encodeURIComponent(first.body.meta.nextCursor)}`);
    expect([...first.body.data, ...second.body.data]).toHaveLength(4);
    expect(second.body.meta.nextCursor).toBeNull();
  });

  it("refuses a state, a mode or a search it does not understand", async () => {
    for (const q of ["status=lost", "mode=robot", "q=", `q=${"x".repeat(101)}`]) expect((await get(`/bids?${RANGE}&${q}`)).status, q).toBe(400);
  });
});

describe("the summary above the history", () => {
  it("counts every state, and the bids that were sent by how they were made", async () => {
    const { data } = (await get(`/bids/summary?${RANGE}`)).body;
    expect(data.total).toBe(10);
    expect(data.states).toEqual({ placed: 4, simulated: 1, failed: 2, pending: 1, withdrawn: 1, vanished: 1 });
    // sent = placed, simulated, withdrawn, vanished
    expect(data.sent).toEqual({ count: 7, sealed: 1, ai: 1, template: 5, external: 1 });
  });

  it("agrees with the list: each state's count is what choosing it shows", async () => {
    const { states } = (await get(`/bids/summary?${RANGE}`)).body.data as { states: Record<string, number> };
    for (const [state, count] of Object.entries(states)) expect((await get(`/bids?${RANGE}&status=${state}`)).body.meta.total, state).toBe(count);
  });

  it("follows who made the bid and the search, but not a state (it counts them all)", async () => {
    const auto = (await get(`/bids/summary?${RANGE}&mode=auto`)).body.data;
    expect(auto.total).toBe(5);
    expect(auto.states).toEqual({ placed: 1, simulated: 1, failed: 1, pending: 1, withdrawn: 0, vanished: 1 });
    expect((await get(`/bids/summary?${RANGE}&q=alpha`)).body.data.total).toBe(1);
    expect((await get(`/bids/summary?${RANGE}&status=failed`)).body.data.states.placed).toBe(4); // an unknown query key changes nothing
  });

  it("averages the amount per currency, and never mixes currencies", async () => {
    const { averages } = (await get(`/bids/summary?${RANGE}`)).body.data;
    // USD sent: 200, 100, 300, 100 (vanished), 100 (withdrawn), 50 (simulated); EUR: 90
    expect(averages).toEqual([
      { currency: "USD", count: 6, average: 141.67 },
      { currency: "EUR", count: 1, average: 90 },
    ]);
  });

  it("is empty, not an error, for an empty range, and is private to the account", async () => {
    expect((await get("/bids/summary?from=2026-01-01&to=2026-01-02")).body.data).toMatchObject({ total: 0, averages: [], sent: { count: 0 } });
    const other = await w.addSecondUser();
    await seed({ title: "Not mine", accountId: other.accountId, at: "2026-10-12T10:00:00Z" });
    expect((await get(`/bids/summary?${RANGE}`)).body.data.total).toBe(10);
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/bids/summary?${RANGE}`)).body.data.total).toBe(1);
    expect((await get("/bids/summary?from=2026-10-01")).status).toBe(400);
  });
});

describe("one bid in full", () => {
  it("says how it was priced and written, which profile and skill it used, and why a failed bid did not go out", async () => {
    const ok = (await get(`/bids?${RANGE}&q=alpha`)).body.data[0];
    expect(ok).toMatchObject({ state: "placed", priceSource: "skill_rule", skill: { id: 3, name: "PHP" }, profile: { freelancerProfileId: 9, name: "Web developer" }, sealed: true, kind: "ai", reason: null });
    const fallback = (await get(`/bids?${RANGE}&q=beta`)).body.data[0];
    expect(fallback).toMatchObject({ priceSource: "formula", aiFallback: "AI_UNAVAILABLE", kind: "basic", skill: null, profile: null });

    const failed = (await get(`/bids?${RANGE}&q=${encodeURIComponent("Eta failed")}`)).body.data[0];
    expect(failed).toMatchObject({ state: "failed", errorCode: "PREFERRED_ONLY", reason: "Only Preferred Freelancers can bid on this project." });
    const odd = (await get(`/bids?${RANGE}&q=odd`)).body.data[0];
    expect(odd.reason).toContain("400:ProjectExceptionCodes.NEW_THING");
  });

  it("gives each try at sending with what Freelancer said in plain words", async () => {
    const id = (await get(`/bids?${RANGE}&q=${encodeURIComponent("Eta failed")}`)).body.data[0].id;
    await w.pool.query(
      `INSERT INTO bid_attempts (bid_id, attempt_no, outcome, http_status, error_code, retryable, duration_ms) VALUES
         ($1, 1, 'retry', 400, 'BID_TOO_EARLY', true, 120), ($1, 2, 'retry', null, 'RETRY', true, 30), ($1, 3, 'skip', 403, 'PREFERRED_ONLY', false, 90), ($1, 4, 'failed', 400, '400:SomeNewCode', false, 10)`,
      [id],
    );
    const { attempts } = (await get(`/bids/${id}`)).body.data;
    expect(attempts.map((a: { attemptNo: number; message: string | null }) => [a.attemptNo, a.message !== null])).toEqual([[1, true], [2, true], [3, true], [4, true]]);
    expect(attempts[0].message).toContain("too early");
    expect(attempts[3].message).toContain("does not recognise");
  });

  it("shows no reason for a bid that went out, even if an old error code is left on it", async () => {
    const id = await seed({ title: "Recovered", status: "placed", errorCode: "RETRY", at: "2026-10-13T10:00:00Z" });
    expect((await get(`/bids/${id}`)).body.data.reason).toBeNull();
  });
});

describe("the spreadsheet follows the same narrowing", () => {
  it("holds the bids that were sent by default, as it always has, with the new columns", async () => {
    const bytes = (await download(RANGE)).body as Buffer;
    expect(rows(bytes)).toBe(8); // the seven sent bids and "Recovered", which is placed too
    const xml = everything(bytes);
    for (const text of ["Result", "Reason", "Profile", "Skill", "Price set by", "Proposal", "Skill price", "Web developer", "PHP", "Template (AI fell back)", "Vanished", "Withdrawn", "Written on Freelancer"]) expect(xml, text).toContain(text);
    expect(xml).not.toContain("Eta failed");
    expect(xml).not.toContain("Iota pending");
  });

  it("adds failed and pending bids, with the reason, when asked for every state", async () => {
    const bytes = (await download(`${RANGE}&status=all`)).body as Buffer;
    const xml = everything(bytes);
    expect(xml).toContain("Eta failed");
    expect(xml).toContain("Iota pending");
    expect(xml).toContain("Only Preferred Freelancers can bid on this project.");
    expect(rows(bytes)).toBe(11);
  });

  it("holds just one state, or one kind of maker, or one search", async () => {
    expect(rows((await download(`${RANGE}&status=failed`)).body as Buffer)).toBe(2);
    expect(rows((await download(`${RANGE}&status=vanished`)).body as Buffer)).toBe(1);
    expect(rows((await download(`${RANGE}&status=all&mode=external`)).body as Buffer)).toBe(1);
    expect(rows((await download(`${RANGE}&status=all&q=alpha`)).body as Buffer)).toBe(1);
  });

  it("refuses a state it does not know", async () => {
    expect((await w.api.get(`${A()}/bids/export?${RANGE}&status=lost`)).status).toBe(400);
  });
});
