import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
let n = 0;

interface BidSeed {
  at: string;
  accountId?: number;
  kind?: "ai" | "basic";
  source?: "autobid" | "quick" | "custom_ui" | "external";
  status?: "pending" | "placed" | "simulated" | "failed";
  title?: string;
  model?: string | null;
  tokens?: [number, number];
}

/** Writes a bid straight into the table at a chosen time, so the date maths can be tested exactly. */
async function seed(b: BidSeed): Promise<number> {
  const kind = b.kind ?? "basic";
  const res = await w.pool.query<{ id: string }>(
    `INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, budget_min, budget_max, avg_bid_at_bid, bid_count_at_bid, source, kind, amount, period_days, description, status, placed_at, created_at, ai_model, ai_input_tokens, ai_output_tokens, project_type, project_summary, project_skills, client_country, client_rating)
     VALUES ($1, $2, $3, $4::timestamptz - interval '2 minutes', 'USD', 250, 750, 400, 12, $5, $6, 500, 7, $7, $8, CASE WHEN $8 = 'placed' THEN $4::timestamptz END, $4::timestamptz, $9, $10, $11, 'fixed', 'Needs a website', '[{"id":3,"name":"PHP"}]'::jsonb, 'US', 4.5)
     RETURNING id`,
    [b.accountId ?? w.accountId, 60_000_000 + n++, b.title ?? `Project ${n}`, b.at, b.source ?? "autobid", kind, `Proposal text ${n}`, b.status ?? "placed", kind === "ai" ? (b.model ?? "model-x") : null, b.tokens?.[0] ?? null, b.tokens?.[1] ?? null],
  );
  return Number(res.rows[0]!.id);
}

const get = (path: string) => w.api.get(`/api/v1/accounts/${w.accountId}${path}`);

beforeAll(async () => {
  w = await startWorld({}, 45_000_000);
  // "Today" is 2026-11-24 12:00 UTC. A spread of bids across days, kinds, sources and statuses.
  await seed({ at: "2026-11-24T10:00:00Z", kind: "ai", model: "model-x", tokens: [1000, 200], title: "today ai" });
  await seed({ at: "2026-11-24T09:00:00Z", title: "today basic" });
  await seed({ at: "2026-11-24T20:30:00Z", title: "late evening UTC" }); // 2026-11-25 01:30 in Karachi
  await seed({ at: "2026-11-23T10:00:00Z", kind: "ai", model: "model-y", tokens: [500, 100], title: "yesterday ai" });
  await seed({ at: "2026-11-23T11:00:00Z", source: "external", status: "placed", title: "yesterday by hand" });
  await seed({ at: "2026-11-20T10:00:00Z", status: "simulated", title: "older simulated" });
  await seed({ at: "2026-11-24T08:00:00Z", status: "failed", title: "failed one" });
  await seed({ at: "2026-11-24T08:30:00Z", status: "pending", title: "pending one" });
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("the bid history with a date range", () => {
  it("lists bids newest first with a total, and leaves out the proposal text", async () => {
    const res = await get("/bids?limit=3");
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(8); // every row the list pages through, failed and pending included
    expect(res.body.data).toHaveLength(3);
    expect(res.body.meta.nextCursor).toBeTruthy();
    expect(res.body.data[0].title).toBe("late evening UTC");
    expect(JSON.stringify(res.body.data)).not.toContain("Proposal text");
  });

  it("keeps one calendar day in the person's own zone: the same instant is two different days", async () => {
    const utc = await get("/bids?from=2026-11-24&to=2026-11-24&tz=UTC");
    expect(utc.body.data.map((b: { title: string }) => b.title).sort()).toEqual(["failed one", "late evening UTC", "pending one", "today ai", "today basic"]);
    expect(utc.body.meta.total).toBe(5);

    const karachi24 = await get("/bids?from=2026-11-24&to=2026-11-24&tz=Asia/Karachi");
    expect(karachi24.body.data.map((b: { title: string }) => b.title).sort()).toEqual(["failed one", "pending one", "today ai", "today basic"]);
    const karachi25 = await get("/bids?from=2026-11-25&to=2026-11-25&tz=Asia/Karachi");
    expect(karachi25.body.data.map((b: { title: string }) => b.title)).toEqual(["late evening UTC"]);
  });

  it("counts a whole range, not just the page, and pages through it without repeating or skipping", async () => {
    const range = "from=2026-11-20&to=2026-11-24&tz=UTC";
    const first = await get(`/bids?${range}&limit=4`);
    expect(first.body.meta.total).toBe(8);
    const second = await get(`/bids?${range}&limit=4&cursor=${encodeURIComponent(first.body.meta.nextCursor)}`);
    const all = [...first.body.data, ...second.body.data].map((b: { id: number }) => b.id);
    expect(all).toHaveLength(8);
    expect(new Set(all).size).toBe(8);
    expect(second.body.meta.nextCursor).toBeNull();
  });

  it("answers an empty range with an empty list and a zero total", async () => {
    const res = await get("/bids?from=2026-01-01&to=2026-01-02");
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.total).toBe(0);
  });

  it("rejects half a range, a backwards range and an unknown zone", async () => {
    for (const q of ["from=2026-11-01", "from=2026-11-05&to=2026-11-01", "from=2026-11-01&to=2026-11-02&tz=Mars/Olympus"]) {
      const res = await get(`/bids?${q}`);
      expect(res.status, q).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("shows what was copied from the project when the bid was made", async () => {
    const res = await get("/bids?limit=1");
    expect(res.body.data[0]).toMatchObject({
      projectType: "fixed",
      summary: "Needs a website",
      skills: [{ id: 3, name: "PHP" }],
      client: { country: "US", rating: 4.5 },
      sealed: false,
      avgBidAtBid: 400,
      bidCountAtBid: 12,
      budget: { min: 250, max: 750 },
    });
  });
});

describe("one bid in full", () => {
  it("has the proposal text, the templates and the tries made to send it", async () => {
    const id = await seed({ at: "2026-11-24T11:00:00Z", kind: "ai", model: "model-z", tokens: [123, 45], title: "detail me" });
    await w.pool.query("INSERT INTO bid_attempts (bid_id, attempt_no, outcome, http_status, retryable, duration_ms) VALUES ($1, 1, 'retry', 503, true, 120), ($1, 2, 'success', 200, false, 80)", [id]);
    const res = await get(`/bids/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id, title: "detail me", kind: "ai", aiModel: "model-z", ai: { model: "model-z", inputTokens: 123, outputTokens: 45 } });
    expect(res.body.data.text).toMatch(/^Proposal text/);
    expect(res.body.data.attempts.map((a: { attemptNo: number; outcome: string; httpStatus: number | null }) => [a.attemptNo, a.outcome, a.httpStatus])).toEqual([
      [1, "retry", 503],
      [2, "success", 200],
    ]);
  });

  it("answers 404 for another account's bid, for a bid that does not exist, and 400 for a bad id", async () => {
    const other = await w.addSecondUser();
    const theirs = await seed({ at: "2026-11-24T11:00:00Z", accountId: other.accountId, title: "not yours" });
    expect((await get(`/bids/${theirs}`)).status).toBe(404);
    expect((await get("/bids/99999999")).status).toBe(404);
    expect((await get("/bids/abc")).status).toBe(400);
    // They see their own, and not mine.
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/bids/${theirs}`)).status).toBe(200);
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/bids`)).body.data.map((b: { title: string }) => b.title)).toEqual(["not yours"]);
  });
});

describe("bid stats", () => {
  it("covers the last 7 days by default, lists empty days as zero, and splits AI, template and hand-placed bids", async () => {
    const res = await get("/bids/stats");
    expect(res.status).toBe(200);
    const { range, daily, totals } = res.body.data;
    expect(range).toEqual({ from: "2026-11-18", to: "2026-11-24", tz: "UTC" });
    expect(daily).toHaveLength(7);
    const day = (d: string) => daily.find((x: { date: string }) => x.date === d);
    expect(day("2026-11-24")).toMatchObject({ count: 4, ai: 2, basic: 2, external: 0 }); // two seeded here, two more seeded by the detail test
    expect(day("2026-11-23")).toMatchObject({ count: 2, ai: 1, basic: 0, external: 1 });
    expect(day("2026-11-22")).toMatchObject({ count: 0, ai: 0, basic: 0, external: 0 });
    expect(day("2026-11-20")).toMatchObject({ count: 1, basic: 1 });
    expect(totals).toMatchObject({ simulated: 1 });
  });

  it("counts only bids actually made (never a failed or pending one), and never counts a bid placed by hand as an AI bid", async () => {
    const { totals } = (await get("/bids/stats?from=2026-11-20&to=2026-11-24")).body.data;
    expect(totals.count).toBe(totals.ai + totals.basic + totals.external);
    expect(totals.external).toBe(1);
    expect(totals.placed + totals.simulated).toBe(totals.count);
  });

  it("adds up AI tokens and says which model wrote how many", async () => {
    const { tokens, byModel } = (await get("/bids/stats?from=2026-11-20&to=2026-11-24")).body.data;
    expect(tokens).toEqual({ input: 1000 + 500 + 123, output: 200 + 100 + 45 });
    expect(byModel).toEqual([
      { model: "model-x", count: 1, inputTokens: 1000, outputTokens: 200 },
      { model: "model-y", count: 1, inputTokens: 500, outputTokens: 100 },
      { model: "model-z", count: 1, inputTokens: 123, outputTokens: 45 },
    ].sort((a, b) => b.count - a.count || a.model.localeCompare(b.model)));
  });

  it("groups by the day in the person's zone", async () => {
    const { daily } = (await get("/bids/stats?from=2026-11-24&to=2026-11-25&tz=Asia/Karachi")).body.data;
    expect(daily).toEqual([
      expect.objectContaining({ date: "2026-11-24", count: 3 }),
      expect.objectContaining({ date: "2026-11-25", count: 1 }),
    ]);
  });

  it("only counts the account's own bids", async () => {
    const other = await w.addSecondUser();
    const theirs = await other.agent.get(`/api/v1/accounts/${other.accountId}/bids/stats?from=2026-11-20&to=2026-11-24`);
    expect(theirs.body.data.totals.count).toBe(1); // only the one bid seeded for them
    expect((await get("/bids/stats?from=2026-11-20&to=2026-11-24")).body.data.totals.count).toBe(7);
  });

  it("rejects a range that is too long or half given", async () => {
    expect((await get("/bids/stats?from=2026-01-01&to=2026-12-31")).status).toBe(400);
    expect((await get("/bids/stats?from=2026-01-01")).status).toBe(400);
  });
});

describe("the account list says whether autobid is on", () => {
  it("is false until autobidding is switched on, and follows it", async () => {
    const before = await w.api.get("/api/v1/accounts");
    expect(before.body.data[0].autobidEnabled).toBe(false);
    const on = await w.api.put(`/api/v1/accounts/${w.accountId}/autobid`).send({ enabled: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((await w.api.get("/api/v1/accounts")).body.data[0].autobidEnabled).toBe(true);
    await w.api.put(`/api/v1/accounts/${w.accountId}/autobid`).send({ enabled: false });
    expect((await w.api.get(`/api/v1/accounts/${w.accountId}`)).body.data.autobidEnabled).toBe(false);
  });
});

describe("retention cleanup for bids and audit entries", () => {
  it("deletes rows older than the retention window while preserving recent rows", async () => {
    const oldBidId = await seed({ at: "2026-06-01T10:00:00Z", title: "very old bid" });
    await w.pool.query(
      "INSERT INTO audit_log (account_id, action, details, created_at) VALUES ($1, 'autobid.updated', '{}'::jsonb, '2026-01-01T00:00:00Z'), ($1, 'autobid.updated', '{}'::jsonb, '2026-11-24T00:00:00Z')",
      [w.accountId],
    );
    const purgedBids = await w.container.services.bids.purge(90, new Date("2026-11-25T00:00:00Z"));
    const purgedAudit = await w.container.services.audit.purge(180, new Date("2026-11-25T00:00:00Z"));
    expect(purgedBids).toBeGreaterThanOrEqual(1);
    expect(purgedAudit).toBeGreaterThanOrEqual(1);
    expect((await get(`/bids/${oldBidId}`)).status).toBe(404);
    expect((await get("/bids?from=2026-11-20&to=2026-11-24")).body.meta.total).toBeGreaterThanOrEqual(7);
  });
});
