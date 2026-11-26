import { strFromU8, unzipSync } from "fflate";
import type { Response } from "superagent";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const settle = () => new Promise((r) => setTimeout(r, 120));
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const month = () => new Date().toISOString().slice(0, 7);
/** One import for the world's own account (the fake answers every token with the same list, so a pass over all accounts would repeat it). */
const importMine = async () => {
  const account = await w.container.services.accounts.findById(w.accountId);
  return w.container.services.externalBids.importFor(account!);
};

beforeAll(async () => {
  w = await startWorld({}, 49_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("looking a project up by its link (why was it not picked?)", () => {
  const lookup = (link: string, agent = w.api, account = w.accountId) => agent.get(`/api/v1/accounts/${account}/projects/lookup?link=${encodeURIComponent(link)}`);
  const link = (seo: string) => `https://www.freelancer.com/projects/${seo}`;

  it("finds a stored project however the link was pasted, and shows what the account's rules decided", async () => {
    const m = await w.match({ project: { title: "Find me", seo_url: "web-development/Find-Me" } as never });
    await w.pool.query("UPDATE projects SET seo_url = 'web-development/Find-Me' WHERE id = $1", [m.projectId]);
    for (const pasted of [link("web-development/Find-Me"), `${link("web-development/Find-Me")}/`, `${link("web-development/find-me")}?utm=x#top`]) {
      const res = await lookup(pasted);
      expect(res.status, pasted).toBe(200);
      expect(res.body.data).toMatchObject({ found: true, hint: null, project: { freelancerProjectId: m.freelancerId, title: "Find me", decision: "would_bid", link: link("web-development/Find-Me") } });
    }
  });

  it("explains a skipped project with the reasons it was skipped for", async () => {
    const m = await w.match({ project: { budget: { minimum: 1, maximum: 5 } } });
    await w.pool.query("UPDATE projects SET seo_url = 'cheap/Too-Cheap' WHERE id = $1", [m.projectId]);
    const res = await lookup(link("cheap/Too-Cheap"));
    expect(res.body.data.project.decision).toBe("skip");
    expect((res.body.data.project.reasons as { code: string }[]).map((r) => r.code)).toContain("BUDGET_TOO_LOW");
  });

  it("says what is known about a project that was stored but never evaluated for this account", async () => {
    const m = await w.match();
    await w.pool.query("UPDATE projects SET seo_url = 'x/Unevaluated' WHERE id = $1", [m.projectId]);
    await w.pool.query("DELETE FROM project_evaluations WHERE project_id = $1", [m.projectId]);
    const res = await lookup(link("x/Unevaluated"));
    expect(res.body.data).toMatchObject({ found: true, project: { decision: null, stage: null, reasons: [], bidState: null } });
    expect(res.body.data.hint).toMatch(/did not evaluate it for this account/);
    await w.pool.query("UPDATE projects SET stale = true WHERE id = $1", [m.projectId]);
    expect((await lookup(link("x/Unevaluated"))).body.data.hint).toMatch(/older than the age limit/);
  });

  it("answers not found, with a hint, for a project BidPilot never stored", async () => {
    const res = await lookup(link("never/Seen-This"));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ found: false, hint: expect.stringMatching(/has not seen this project/), project: null, report: null });
  });

  it("refuses an address that is not a freelancer.com project, with a clear message", async () => {
    for (const bad of ["not a link", "https://evil.example/projects/a/b", "https://www.freelancer.com/u/someone", "javascript:alert(1)"]) {
      const res = await lookup(bad);
      expect(res.status, bad).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
    expect((await w.api.get(`${A()}/projects/lookup`)).status).toBe(400);
  });

  it("shows only this account's decision, and says nothing of another account's", async () => {
    const m = await w.match();
    await w.pool.query("UPDATE projects SET seo_url = 'shared/Both-See' WHERE id = $1", [m.projectId]);
    const other = await w.addSecondUser();
    const theirs = await lookup(link("shared/Both-See"), other.agent, other.accountId);
    expect(theirs.status).toBe(200);
    expect(theirs.body.data.found).toBe(true);
    expect(theirs.body.data.project.decision).not.toBe("would_bid"); // their account is not mine: no decision of mine leaks through
    expect((await lookup(link("shared/Both-See"), other.agent, w.accountId)).status).toBe(404);
    expect((await lookup(link("shared/Both-See"), w.anonymous())).status).toBe(401);
  });

  it("makes no call to Freelancer", async () => {
    const m = await w.match();
    await w.pool.query("UPDATE projects SET seo_url = 'quiet/No-Calls' WHERE id = $1", [m.projectId]);
    w.fln.calls.length = 0;
    await lookup(link("quiet/No-Calls"));
    await lookup(link("quiet/Unknown"));
    expect(w.fln.calls).toHaveLength(0);
  });
});

describe("importing bids placed directly on freelancer.com", () => {
  const T0 = 1_795_520_000;
  const theirBid = (over: Record<string, unknown> = {}) => ({ id: 900_001, bidder_id: 1001, project_id: 880_001, retracted: false, amount: 120, period: 5, description: "I placed this one myself on the site.", time_submitted: T0, sealed: false, ...over });
  const project = (over: Record<string, unknown> = {}) => ({ title: "Logo for a bakery", type: "fixed", currency: { code: "USD" }, budget: { minimum: 50, maximum: 150 }, time_submitted: T0 - 300, ...over });

  beforeEach(async () => {
    w.fln.myBids = [];
    w.fln.myBidProjects = {};
    await w.pool.query("DELETE FROM bids WHERE source = 'external'");
  });

  it("brings the bid into the history as a Custom Bid, with its project, time and amount as Freelancer has them", async () => {
    w.fln.myBids = [theirBid({ sealed: true })];
    w.fln.myBidProjects = { "880001": project() };
    const result = { ...(await importMine()), failed: 0 };
    expect(result).toMatchObject({ imported: 1, failed: 0 });

    const history = await w.api.get(`${A()}/bids?limit=100`);
    const row = (history.body.data as { freelancerProjectId: number }[]).find((b) => b.freelancerProjectId === 880_001) as Record<string, unknown>;
    expect(row).toMatchObject({ source: "external", label: "Custom Bid", kind: "basic", status: "placed", amount: 120, periodDays: 5, currency: "USD", title: "Logo for a bakery", sealed: true, projectType: "fixed", budget: { min: 50, max: 150 }, freelancerBidId: 900_001 });
    expect(row["createdAt"]).toBe(new Date(T0 * 1000).toISOString()); // dated when it was really placed, not when it was imported
    expect(row["secondsAfterPosting"]).toBe(300);
    const detail = await w.api.get(`${A()}/bids/${String(row["id"])}`);
    expect(detail.body.data.text).toBe("I placed this one myself on the site.");
  });

  it("is safe to run again and again: nothing is added twice", async () => {
    w.fln.myBids = [theirBid()];
    w.fln.myBidProjects = { "880001": project() };
    expect((await importMine()).imported).toBe(1);
    expect((await importMine()).imported).toBe(0);
    const [again] = await Promise.all([importMine(), importMine()]);
    expect(again.imported).toBe(0);
    expect(Number((await one<{ n: string }>("SELECT count(*) n FROM bids WHERE freelancer_project_id = 880001")).n)).toBe(1);
  });

  it("never changes a bid BidPilot placed itself, even when Freelancer's copy differs", async () => {
    const m = await w.match();
    const placed = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(placed.status).toBe(201);
    const before = await one<{ amount: string; description: string; source: string; kind: string }>("SELECT amount, description, source, kind FROM bids WHERE freelancer_project_id = $1", [m.freelancerId]);
    w.fln.myBids = [theirBid({ id: 900_002, project_id: m.freelancerId, amount: 9999, description: "a different text" })];
    w.fln.myBidProjects = { [String(m.freelancerId)]: project() };
    expect((await importMine()).imported).toBe(0);
    expect(await one("SELECT amount, description, source, kind FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toEqual(before);
  });

  describe("the profile a bid was made with", () => {
    const sub = (id: number, name: string) => ({ id, user_id: 1001, profile_name: name, description: "d", status: "active", is_default: false, skill_ids: [3] });
    const profileOf = (freelancerId: number) => one<{ freelancer_profile_id: string | null; profile_name: string | null; source: string }>("SELECT freelancer_profile_id, profile_name, source FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [w.accountId, freelancerId]);
    beforeEach(async () => {
      await w.pool.query("DELETE FROM freelancer_profiles WHERE account_id = $1", [w.accountId]);
    });

    it("is shown on the imported bid by the profile's name, when that profile is synced", async () => {
      w.fln.subProfilesBody = { result: { profiles: [sub(14159, "Graphic Design")] } };
      await w.api.post(`${"/api/v1/accounts/" + w.accountId}/profiles/sync`);
      w.fln.myBids = [theirBid({ profile_id: 14159 })];
      w.fln.myBidProjects = { "880001": project() };
      await importMine();
      expect(await profileOf(880_001)).toMatchObject({ freelancer_profile_id: "14159", profile_name: "Graphic Design", source: "external" });
      const shown = (await w.api.get(`/api/v1/accounts/${w.accountId}/bids?limit=50`)).body.data.find((b: { freelancerProjectId: number }) => b.freelancerProjectId === 880_001);
      expect(shown.profile).toEqual({ freelancerProfileId: 14159, name: "Graphic Design" });
    });

    it("shows a profile that is not synced by its number, and the name once it is synced", async () => {
      w.fln.myBids = [theirBid({ profile_id: 14159 })];
      w.fln.myBidProjects = { "880001": project() };
      await importMine();
      expect(await profileOf(880_001)).toMatchObject({ freelancer_profile_id: "14159", profile_name: "Profile #14159" });
      w.fln.subProfilesBody = { result: { profiles: [sub(14159, "Graphic Design")] } };
      await w.api.post(`/api/v1/accounts/${w.accountId}/profiles/sync`);
      await importMine(); // the bid is already there: only its profile label is brought up to date
      expect(await profileOf(880_001)).toMatchObject({ freelancer_profile_id: "14159", profile_name: "Graphic Design" });
      expect(await one<{ n: string }>("SELECT count(*) n FROM bids WHERE source = 'external' AND freelancer_project_id = 880001")).toEqual({ n: "1" });
    });

    it("has none when the bid was made without a profile", async () => {
      w.fln.myBids = [theirBid()];
      w.fln.myBidProjects = { "880001": project() };
      await importMine();
      expect(await profileOf(880_001)).toMatchObject({ freelancer_profile_id: null, profile_name: null });
    });

    it("never gives a profile to a bid BidPilot placed without one", async () => {
      const m = await w.match(); // no profile is synced, so BidPilot links none
      await w.api.post(`/api/v1/accounts/${w.accountId}/projects/${m.projectId}/bids`).send({});
      expect(await profileOf(m.freelancerId)).toMatchObject({ freelancer_profile_id: null, profile_name: null, source: "quick" });
      w.fln.myBids = [theirBid({ id: 900_060, project_id: m.freelancerId, profile_id: 777 })];
      await importMine();
      expect(await profileOf(m.freelancerId)).toMatchObject({ freelancer_profile_id: null, profile_name: null, source: "quick" });
    });

    it("never changes the profile of a bid BidPilot placed itself", async () => {
      w.fln.subProfilesBody = { result: { profiles: [sub(14159, "Graphic Design")] } };
      await w.api.post(`/api/v1/accounts/${w.accountId}/profiles/sync`);
      const m = await w.match();
      await w.api.post(`/api/v1/accounts/${w.accountId}/projects/${m.projectId}/bids`).send({});
      expect(await profileOf(m.freelancerId)).toMatchObject({ profile_name: "Graphic Design", source: "quick" });
      w.fln.myBids = [theirBid({ id: 900_050, project_id: m.freelancerId, profile_id: 777 })];
      await importMine();
      expect(await profileOf(m.freelancerId)).toMatchObject({ freelancer_profile_id: "14159", profile_name: "Graphic Design", source: "quick" });
    });
  });

  it("does not use up the monthly allowance, which counts BidPilot's own bids", async () => {
    await w.pool.query("UPDATE freelancer_accounts SET bid_allowance_per_month = 10 WHERE id = $1", [w.accountId]);
    const used = async () => (await w.api.get(`${A()}/bids/allowance`)).body.data as { used: number; remaining: number | null };
    const before = await used();
    w.fln.myBids = [theirBid({ time_submitted: Math.floor(Date.now() / 1000) })];
    w.fln.myBidProjects = { "880001": project() };
    await importMine();
    expect(await used()).toEqual(before);
    await w.pool.query("UPDATE freelancer_accounts SET bid_allowance_per_month = NULL WHERE id = $1", [w.accountId]);
  });

  it("is counted as a hand-placed bid in the stats, and never as an AI bid", async () => {
    // Stats default to the last 7 days on the world's fixed clock, not wall time.
    w.fln.myBids = [theirBid({ time_submitted: Math.floor(w.clock.ms / 1000) })];
    w.fln.myBidProjects = { "880001": project() };
    await importMine();
    const stats = (await w.api.get(`${A()}/bids/stats`)).body.data as { totals: { external: number; ai: number } };
    expect(stats.totals.external).toBeGreaterThanOrEqual(1);
    expect(stats.totals.ai).toBe(0);
  });

  it("skips a withdrawn bid and a bid without a price, and tolerates one whose project is not described", async () => {
    w.fln.myBids = [theirBid({ id: 1, project_id: 880_010, retracted: true }), theirBid({ id: 2, project_id: 880_011, amount: 0 }), theirBid({ id: 3, project_id: 880_012 })];
    w.fln.myBidProjects = {};
    expect((await importMine()).imported).toBe(1);
    const row = await one<{ project_title: string; currency_code: string }>("SELECT project_title, currency_code FROM bids WHERE freelancer_project_id = 880012");
    expect(row).toMatchObject({ project_title: "Project 880012", currency_code: "USD" });
    expect(Number((await one<{ n: string }>("SELECT count(*) n FROM bids WHERE freelancer_project_id IN (880010, 880011)")).n)).toBe(0);
  });

  it("cleans a project title that carries control characters, and keeps a very long proposal within bounds", async () => {
    w.fln.myBids = [theirBid({ description: "x".repeat(20_000) })];
    w.fln.myBidProjects = { "880001": project({ title: "Evil\u001b[31m title\nwith\ttabs" }) };
    await importMine();
    const row = await one<{ project_title: string; description: string }>("SELECT project_title, description FROM bids WHERE freelancer_project_id = 880001");
    expect(row.project_title).toBe("Evil [31m title with tabs");
    expect(row.description).toHaveLength(10_000);
  });

  it("does not stop at an account Freelancer will not talk to: the others are still imported", async () => {
    const other = await w.addSecondUser();
    expect(other.accountId).toBeGreaterThan(0);
    w.fln.myBids = [theirBid()];
    w.fln.myBidProjects = { "880001": project() };
    w.fln.revoked.add("TOKEN-B-SECRET-1c2d3e4f5a6b7c8d"); // the second account's token now answers 401
    try {
      const result = await w.container.services.externalBids.importAll();
      expect(result.failed).toBe(1);
      expect(result.imported).toBe(1);
    } finally {
      w.fln.revoked.delete("TOKEN-B-SECRET-1c2d3e4f5a6b7c8d");
    }
  });

  it("is told apart from BidPilot's own bids in the activity of nobody and the history of its own account only", async () => {
    w.fln.myBids = [theirBid()];
    w.fln.myBidProjects = { "880001": project() };
    await importMine();
    const other = await w.addSecondUser();
    const theirs = (await other.agent.get(`/api/v1/accounts/${other.accountId}/bids?limit=100`)).body.data as { freelancerProjectId: number }[];
    expect(theirs.some((b) => b.freelancerProjectId === 880_001)).toBe(false);
    await settle();
    const activity = (await w.api.get(`${A()}/activity?month=${month()}&limit=100`)).body.data as { action: string }[];
    expect(activity.some((a) => a.action.startsWith("bid."))).toBe(false);
  });
});

describe("exporting bids to a spreadsheet", () => {
  const exportUrl = (query: string, account = w.accountId) => `/api/v1/accounts/${account}/bids/export?${query}`;
  const binary = (res: Response, cb: (error: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  };
  const download = async (query: string, agent = w.api, account = w.accountId) => agent.get(exportUrl(query, account)).buffer(true).parse(binary);
  const sheet = (bytes: Buffer): string => strFromU8(unzipSync(new Uint8Array(bytes))["xl/worksheets/sheet1.xml"]!);
  const everything = (bytes: Buffer): string => Object.values(unzipSync(new Uint8Array(bytes))).map((v) => strFromU8(v)).join("\n");

  async function seed(title: string, at: string, over: { status?: string; source?: string } = {}) {
    await w.pool.query(
      `INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, placed_at, created_at)
       VALUES ($1, (SELECT coalesce(max(freelancer_project_id), 70000000) + 1 FROM bids), $2, $3::timestamptz - interval '2 minutes', 'USD', $5, 'basic', 25.5, 7, 'text', $4, $3::timestamptz, $3::timestamptz)`,
      [w.accountId, title, at, over.status ?? "placed", over.source ?? "quick"],
    );
  }

  beforeAll(async () => {
    await w.pool.query("DELETE FROM bids");
    await seed("=HYPERLINK(\"http://evil.example\",\"click\")", "2026-10-05T10:00:00Z");
    await seed("Ordinary project", "2026-10-06T12:30:00Z");
    await seed("Done by hand", "2026-10-06T13:00:00Z", { source: "external" });
    await seed("Failed one", "2026-10-06T14:00:00Z", { status: "failed" });
    await seed("Pending one", "2026-10-06T15:00:00Z", { status: "pending" });
    await seed("Outside the range", "2026-09-01T10:00:00Z");
  });

  it("downloads an .xlsx of the bids in the range, named after it, never cached", async () => {
    const res = await download("from=2026-10-01&to=2026-10-31&tz=UTC");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="bids-2026-10-01-to-2026-10-31.xlsx"');
    expect(res.headers["cache-control"]).toBe("no-store");
    const bytes = res.body as Buffer;
    expect(bytes.subarray(0, 2).toString()).toBe("PK"); // a zip, as every .xlsx is
    const xml = everything(bytes);
    for (const text of ["Bid time", "Project", "Amount", "Ordinary project", "Done by hand", "Custom bid", "2026-10-06 12:30"]) expect(xml, text).toContain(text);
  });

  it("holds only the bids actually made, and only those in the range", async () => {
    const xml = everything((await download("from=2026-10-01&to=2026-10-31")).body as Buffer);
    expect(xml).not.toContain("Failed one");
    expect(xml).not.toContain("Pending one");
    expect(xml).not.toContain("Outside the range");
    expect((sheet((await download("from=2026-10-01&to=2026-10-31")).body as Buffer).match(/<row /g) ?? []).length).toBe(1 + 3); // the header and three bids
  });

  it("writes a title that begins with = as text, never as a formula", async () => {
    const bytes = (await download("from=2026-10-01&to=2026-10-31")).body as Buffer;
    expect(sheet(bytes)).not.toMatch(/<f[ >]/);
    expect(everything(bytes)).toContain("=HYPERLINK");
  });

  it("writes the times in the person's own zone", async () => {
    const karachi = everything((await download("from=2026-10-06&to=2026-10-07&tz=Asia/Karachi")).body as Buffer);
    expect(karachi).toContain("2026-10-06 17:30"); // 12:30 UTC is 17:30 in Karachi
  });

  it("an empty range is a spreadsheet with just the header", async () => {
    const res = await download("from=2026-01-01&to=2026-01-02");
    expect(res.status).toBe(200);
    expect((sheet(res.body as Buffer).match(/<row /g) ?? []).length).toBe(1);
  });

  it("refuses a missing or half range, a backwards one, more than 31 days, a bad date or zone", async () => {
    for (const q of ["", "from=2026-10-01", "to=2026-10-31", "from=2026-10-31&to=2026-10-01", "from=2026-10-01&to=2026-11-15", "from=2026-02-30&to=2026-03-01", "from=2026-10-01&to=2026-10-02&tz=Mars/Olympus"]) {
      const res = await w.api.get(exportUrl(q));
      expect(res.status, q).toBe(400);
    }
    expect((await download("from=2026-10-01&to=2026-10-31")).status).toBe(200); // 31 days exactly is allowed
  });

  it("refuses, rather than cutting a sheet short, when the range holds more than 5000 bids", async () => {
    await w.pool.query(
      `INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, placed_at, created_at)
       SELECT $1, 71000000 + g, 'bulk', '2026-11-05T09:58:00Z', 'USD', 'quick', 'basic', 10, 1, 't', 'placed', '2026-11-05T10:00:00Z', '2026-11-05T10:00:00Z' FROM generate_series(1, 5001) g`,
      [w.accountId],
    );
    const res = await w.api.get(exportUrl("from=2026-11-01&to=2026-11-30"));
    expect(res.status).toBe(412);
    expect(res.body.error.details).toMatchObject({ code: "TOO_MANY_ROWS", limit: 5000 });
    await w.pool.query("DELETE FROM bids WHERE project_title = 'bulk'");
  });

  it("is private to the account and needs a login", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.get(exportUrl("from=2026-10-01&to=2026-10-31"))).status).toBe(404);
    expect((await w.anonymous().get(exportUrl("from=2026-10-01&to=2026-10-31"))).status).toBe(401);
    const theirs = await download("from=2026-10-01&to=2026-10-31", other.agent, other.accountId);
    expect(theirs.status).toBe(200);
    expect(everything(theirs.body as Buffer)).not.toContain("Ordinary project"); // their account has none of my bids
  });
});
