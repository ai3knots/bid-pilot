import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RecordingBidGateway, type BidOutcome, type BidRequest, type NdaOutcome, type NdaSignature } from "../../src/infra/freelancer/bidGateway.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { MailError, type Mailer, type MailMessage } from "../../src/infra/mail/mailer.js";
import { rawDetails, rawProject, type RawProjectOptions } from "../helpers/rawApi.js";
import { startWorld, type World } from "../helpers/world.js";

/** A mail server that keeps what it is given, fails when told to, or holds a send until released. */
class Mailbox implements Mailer {
  readonly sent: MailMessage[] = [];
  failures = 0;
  hold: Promise<void> | null = null;
  async send(message: MailMessage): Promise<void> {
    if (this.hold) await this.hold;
    if (this.failures > 0) {
      this.failures--;
      throw new MailError("ECONNECTION");
    }
    this.sent.push(message);
  }
  verify(): Promise<void> {
    return Promise.resolve();
  }
}

/** Records like the recording gateway; `signAnswer` and `bidAnswer` make it behave like the live one. */
class NdaGateway extends RecordingBidGateway {
  signAnswer: NdaOutcome | Error | undefined;
  bidFailure: Error | undefined;
  override signNda(accountId: number, signature: NdaSignature): Promise<NdaOutcome> {
    if (this.signAnswer instanceof Error) return Promise.reject(this.signAnswer);
    const simulated = super.signNda(accountId, signature);
    return this.signAnswer ? Promise.resolve(this.signAnswer) : simulated;
  }
  override place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    return this.bidFailure ? Promise.reject(this.bidFailure) : super.place(accountId, bid);
  }
}

const mailbox = new Mailbox();
const gateway = new NdaGateway();
let w: World;
let nextId = 47_500_000;
const A = () => `/api/v1/accounts/${w.accountId}`;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows as T[];
const NDA = { NDA: true };
const COBOL = [{ id: 777, name: "COBOL" }];
const SIGNER = { fullName: "Test Signer", address: "1 Sample Street", city: "Sampleton", state: "SP", phone: "+10000000000", country: "Testland" };
const AGREE = { accept: true, ...SIGNER };

const alerts = () => w.container.services.ndaAlerts!;
/** Moves the clock on by `seconds`, polls once and waits for the mail. */
async function poll(seconds = 61) {
  w.clock.ms += seconds * 1000;
  await w.container.services.ingest.pollOnce();
  await alerts().idle();
}
function post(over: Partial<RawProjectOptions> = {}, ageSeconds = 30) {
  const id = nextId++;
  w.fln.searchResults.unshift(rawProject({ id, upgrades: NDA, time_submitted: Math.floor(w.clock.ms / 1000) - ageSeconds, ...over }));
  w.fln.details.set(id, rawDetails(id, {}));
  w.fln.bidInfo.set(id, { minimum_bid: 250, maximum_bid: 750, default_bid: { amount: 500, period: 7 } });
  return id;
}
const idOf = async (freelancerId: number) => Number((await rows<{ id: string }>("SELECT id FROM projects WHERE freelancer_project_id = $1", [freelancerId]))[0]!.id);
const mailsAbout = (freelancerId: number) => mailbox.sent.filter((m) => m.text.includes(`Project ID: ${freelancerId}`));

beforeAll(async () => {
  w = await startWorld({ gateway, mailer: mailbox, bidding: true }, 47_000_000, { NDA_ALERT_EMAIL: ["team@example.com"], NDA_ALERT_SEARCH_SECONDS: 60, NDA_ALERT_MAX_AGE_MINUTES: 60 });
  w.fln.searchBySkill = true;
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(async () => {
  w.fln.searchResults = [];
  w.fln.upgradeSearchFailure = null;
  mailbox.sent.length = 0;
  mailbox.failures = 0;
  mailbox.hold = null;
  gateway.recorded.length = 0;
  gateway.signed.length = 0;
  gateway.signAnswer = undefined;
  gateway.bidFailure = undefined;
  await w.pool.query("DELETE FROM nda_alerts");
});

describe("email about new NDA projects", () => {
  it("is sent for a project none of the account's skills or filters would ever pick, and the project is listed", async () => {
    const id = post({ jobs: COBOL, title: "Hidden ledger" });
    await poll();
    expect(mailbox.sent).toHaveLength(1);
    expect(mailbox.sent[0]).toMatchObject({ to: ["team@example.com"], subject: "New NDA project on Freelancer: Hidden ledger" });
    expect(mailsAbout(id)).toHaveLength(1);
    const evaluation = await rows<{ decision: string }>("SELECT e.decision FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1", [id]);
    expect(evaluation).toEqual([{ decision: "skip" }]);
    const feed = await w.api.get(`${A()}/projects?listing=nda`);
    expect(feed.body.data.map((p: { freelancerProjectId: number }) => p.freelancerProjectId)).toContain(id);
  });

  it("is sent once, however often the project is seen again", async () => {
    const id = post({});
    await poll();
    await poll();
    await poll();
    expect(mailsAbout(id)).toHaveLength(1);
  });

  it("is not sent for a project without an NDA, or one posted too long ago", async () => {
    post({ upgrades: { NDA: false } });
    post({ jobs: COBOL }, 2 * 3600);
    await poll();
    expect(mailbox.sent).toEqual([]);
  });

  it("asks for NDA projects at most once per interval, while the ordinary search runs every poll", async () => {
    await poll();
    w.fln.reset();
    await poll(10);
    await poll(10);
    const searches = w.fln.callsTo(/projects\/active/);
    expect(searches).toHaveLength(2);
    expect(searches.filter((c) => c.params?.["project_upgrades"])).toHaveLength(0);
    await poll(60);
    expect(w.fln.callsTo(/projects\/active/).filter((c) => c.params?.["project_upgrades"])).toHaveLength(1);
  });

  it("a failing NDA search does not fail the poll", async () => {
    w.fln.upgradeSearchFailure = new FlnError("HTTP 500", { status: 500, retryable: true });
    const id = post({});
    await poll();
    expect(mailsAbout(id)).toHaveLength(1); // the ordinary search still saw it
    const [run] = await rows<{ outcome: string }>("SELECT outcome FROM poll_runs ORDER BY id DESC LIMIT 1");
    expect(run!.outcome).toBe("ok");
  });

  it("is tried again after a mail failure, and given up after the last try", async () => {
    mailbox.failures = 1;
    const id = post({});
    await poll();
    expect(mailbox.sent).toEqual([]);
    expect((await rows<{ status: string; attempts: number; last_error: string }>("SELECT status, attempts, last_error FROM nda_alerts"))[0]).toMatchObject({ status: "pending", attempts: 1, last_error: "ECONNECTION" });
    await poll();
    expect(mailsAbout(id)).toHaveLength(1);

    mailbox.failures = 100;
    post({});
    await poll();
    for (let i = 0; i < 8; i++) await poll(3700);
    expect((await rows<{ status: string; attempts: number }>("SELECT status, attempts FROM nda_alerts ORDER BY id DESC LIMIT 1"))[0]).toEqual({ status: "failed", attempts: 6 });
  });

  it("a mail server that hangs does not hold up the poll", async () => {
    let release!: () => void;
    mailbox.hold = new Promise<void>((resolve) => (release = resolve));
    const id = post({});
    w.clock.ms += 61_000;
    await w.container.services.ingest.pollOnce();
    expect(mailbox.sent).toEqual([]);
    release();
    await alerts().idle();
    expect(mailsAbout(id)).toHaveLength(1);
  });
});

describe("autobid and NDA projects", () => {
  it("never signs and never bids, even on a project that matches in every other way", async () => {
    await w.container.services.accounts.update(w.userId, w.accountId, { executionMode: "auto" });
    await w.container.services.autobid.update(w.userId, { id: w.accountId, status: "active", executionMode: "auto" } as never, { enabled: true, delaySeconds: 0, intervalSeconds: 0, bidsLimit: null, timeLimitMinutes: null });
    w.clock.ms += 1000;
    const id = post({});
    await poll();
    await w.container.bidding!.orchestrator.reconcile();
    const [evaluation] = await rows<{ decision: string; reasons: { code: string }[] }>("SELECT e.decision, e.reasons FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1", [id]);
    expect(evaluation!.decision).toBe("skip");
    expect(evaluation!.reasons.map((r) => r.code)).toEqual(["UPGRADE_BLOCKED"]);
    expect([gateway.signed.length, gateway.recorded.length]).toEqual([0, 0]);
  });
});

describe("Sign NDA and bid", () => {
  async function listed(over: Partial<RawProjectOptions> = {}) {
    const freelancerId = post(over);
    await poll();
    return { freelancerId, projectId: await idOf(freelancerId) };
  }
  const sign = (projectId: number, body: object = { nda: AGREE }) => w.api.post(`${A()}/projects/${projectId}/bids`).send(body);
  const bidsOn = (freelancerId: number) => rows<{ status: string }>("SELECT status FROM bids WHERE freelancer_project_id = $1", [freelancerId]);

  it("signs with the person's details, then bids, and remembers the details without logging them", async () => {
    expect((await w.api.get(`${A()}/bids/nda-signer`)).body.data).toEqual({ signer: null });
    const settings = (await w.api.put(`${A()}/bids/settings`).send({ sealedBids: true })).body.data;
    const m = await listed();
    const res = await sign(m.projectId);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ nda: "simulated", simulated: true });
    expect(gateway.signed).toEqual([{ accountId: w.accountId, signature: { freelancerProjectId: m.freelancerId, ...SIGNER } }]);
    expect(gateway.recorded.map((r) => r.bid.freelancerProjectId)).toEqual([m.freelancerId]);

    expect((await w.api.get(`${A()}/bids/nda-signer`)).body.data).toEqual({ signer: SIGNER });
    // saving the signer leaves the settings alone, and saving settings leaves the signer alone
    expect((await w.api.get(`${A()}/bids/settings`)).body.data).toEqual(settings);
    await w.api.put(`${A()}/bids/settings`).send({ sealedBids: false });
    expect((await w.api.get(`${A()}/bids/nda-signer`)).body.data).toEqual({ signer: SIGNER });

    const audit = await rows<{ action: string; details: unknown }>("SELECT action, details FROM audit_log WHERE account_id = $1", [w.accountId]);
    expect(audit.map((a) => a.action)).toContain("nda.simulated");
    expect(JSON.stringify(audit)).not.toMatch(/Test Signer|Sample Street|10000000000/);
  });

  it("signs nothing without the person's agreement or with a detail missing", async () => {
    const m = await listed();
    for (const nda of [{ ...AGREE, accept: false }, SIGNER, { ...AGREE, fullName: "" }, { ...AGREE, phone: "call me" }]) expect((await sign(m.projectId, { nda })).status).toBe(400);
    expect(gateway.signed).toEqual([]);
    expect(await bidsOn(m.freelancerId)).toEqual([]);
  });

  it("refuses on a project that asks for no NDA", async () => {
    const m = await listed({ upgrades: { NDA: false } });
    const res = await sign(m.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error.details.code).toBe("NOT_AN_NDA_PROJECT");
    expect(gateway.signed).toEqual([]);
  });

  it("signs nothing when the bid could not be sent anyway", async () => {
    const outside = await listed({ jobs: COBOL });
    expect((await sign(outside.projectId)).status).toBe(412); // no skill of the account to write a proposal around
    const m = await listed();
    expect((await sign(m.projectId, { nda: AGREE, amount: 5000 })).status).toBe(400); // outside Freelancer's range
    expect(gateway.signed).toEqual([]);

    // with the person's own text and price, a project outside the account's skills can be signed and bid on
    const res = await sign(outside.projectId, { nda: AGREE, text: "I can do this work for you and start today.", amount: 400, periodDays: 5 });
    expect(res.status).toBe(201);
    expect(gateway.signed).toHaveLength(1);

    // and never twice: the second request is refused before the signature
    expect((await sign(outside.projectId, { nda: AGREE, text: "Again, please let me do this work.", amount: 400, periodDays: 5 })).status).toBe(409);
    expect(gateway.signed).toHaveLength(1);
  });

  it("places no bid when Freelancer refuses or does not answer the signature", async () => {
    const m = await listed();
    gateway.signAnswer = new FlnError("HTTP 403 X", { status: 403, errorCode: "X" });
    const refused = await sign(m.projectId);
    expect(refused.status).toBe(412);
    expect(refused.body.error.details.code).toBe("NDA_SIGN_FAILED");
    gateway.signAnswer = new FlnError("network error (ECONNRESET)", { retryable: true });
    const lost = await sign(m.projectId);
    expect(lost.status).toBe(502);
    expect(lost.body.error.details.code).toBe("NDA_SIGN_UNCONFIRMED");
    expect(gateway.recorded).toEqual([]);
    expect(await bidsOn(m.freelancerId)).toEqual([]);
  });

  it("goes on when the NDA was already signed", async () => {
    const m = await listed();
    gateway.signAnswer = { kind: "already_signed" };
    const res = await sign(m.projectId);
    expect(res.status).toBe(201);
    expect(res.body.data.nda).toBe("already_signed");
  });

  it("says that the NDA stands when the bid then fails", async () => {
    const m = await listed();
    gateway.signAnswer = { kind: "signed" };
    gateway.bidFailure = new FlnError("HTTP 400 ProjectExceptionCodes.BID_PERIOD_INVALID", { status: 400, errorCode: "ProjectExceptionCodes.BID_PERIOD_INVALID" });
    const res = await sign(m.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error.message).toMatch(/^The NDA is signed, but the bid was not placed\./);
    expect(await bidsOn(m.freelancerId)).toEqual([{ status: "failed" }]);
  });

  it("is not reachable for another person's account", async () => {
    const m = await listed();
    const other = await w.addSecondUser();
    expect((await other.agent.get(`${A()}/bids/nda-signer`)).status).toBe(404);
    expect((await other.agent.post(`${A()}/projects/${m.projectId}/bids`).send({ nda: AGREE })).status).toBe(404);
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/bids/nda-signer`)).body.data).toEqual({ signer: null });
    expect(gateway.signed).toEqual([]);
  });
});
