import { describe, expect, it } from "vitest";
import { ConfigError, loadEnv } from "../../src/config/env.js";
import { LiveBidGateway, RecordingBidGateway, type NdaSignature } from "../../src/infra/freelancer/bidGateway.js";
import { searchActiveProjects, type FlnProject } from "../../src/infra/freelancer/projectsApi.js";
import { LocalRateLimitError } from "../../src/infra/freelancer/rateLimited.js";
import { FlnError, type FreelancerReader } from "../../src/infra/freelancer/reader.js";
import type { RateBudget } from "../../src/infra/redis/rateBudget.js";
import { composeAlert } from "../../src/modules/nda-alerts/index.js";

const TOKEN = "TOKEN-SECRET-abcdef123456";
const SIGNATURE: NdaSignature = { freelancerProjectId: 40_849_013, fullName: "Test Signer", address: "1 Sample Street", city: "Sampleton", state: "SP", phone: "+10000000000", country: "Testland" };

const project = (over: Partial<FlnProject> = {}): FlnProject => ({
  freelancerProjectId: 123,
  title: "Secret app",
  description: "Build the thing.",
  type: "fixed",
  status: "active",
  postedAt: new Date("2026-12-03T18:05:30Z"),
  currency: { code: "USD", exchangeRate: 1 },
  budget: { min: 250, max: 750 },
  skills: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }],
  bidCount: 0,
  bidAvg: null,
  isLocal: false,
  isHireMe: false,
  sellerKycRequired: false,
  seoUrl: "php/secret-app",
  language: "en",
  upgrades: { NDA: true },
  ...over,
});

describe("the email about an NDA project", () => {
  it("says what the project is and where it is", () => {
    const { subject, body } = composeAlert(project());
    expect(subject).toBe("New NDA project on Freelancer: Secret app");
    for (const line of ["Title: Secret app", "Type: Fixed price", "Budget: 250 - 750 USD", "Skills: PHP, MySQL", "Posted: 2026-12-03 18:05 UTC", "Link: https://www.freelancer.com/projects/php/secret-app", "Project ID: 123", "Build the thing.", "Sign NDA and bid"]) expect(body).toContain(line);
  });

  it("cannot be bent by a stranger's title: no line breaks reach the subject, and long text is cut", () => {
    const { subject, body } = composeAlert(project({ title: "A\r\nBcc: someone@example.com", description: "x".repeat(5000), seoUrl: "../../evil", type: "hourly" }));
    expect(subject).not.toMatch(/[\r\n]/);
    expect(body).toContain("Budget: 250 - 750 USD per hour");
    expect(body).toContain("Link: not given");
    expect(body.length).toBeLessThan(1200);
  });
});

describe("searching for NDA projects", () => {
  it("asks for the upgrade and no skills", async () => {
    const calls: unknown[] = [];
    const reader: FreelancerReader = { get: (_path, params) => (calls.push(params), Promise.resolve({ status: 200, body: { result: { projects: [], total_count: 0 } } as never, rateLimit: { limit: null, remaining: null, windows: [] }, ms: 1 })) };
    await searchActiveProjects(reader, { skillIds: [], upgrades: ["NDA"], limit: 100 });
    expect(calls[0]).toMatchObject({ project_upgrades: ["NDA"], jobs: [] });
  });
});

describe("signing an NDA (with a fake fetch: nothing here reaches Freelancer)", () => {
  const budget = (allow = true): RateBudget => ({ acquire: () => Promise.resolve({ allowed: allow, retryAfterMs: 4_000 }), observe: () => Promise.resolve() }) as unknown as RateBudget;
  function gateway(status: number, body: unknown, allow = true) {
    const calls: { url: URL; init: RequestInit }[] = [];
    const fetchImpl = ((url: URL, init: RequestInit) => (calls.push({ url, init }), Promise.resolve(new Response(JSON.stringify(body), { status })))) as unknown as typeof fetch;
    return { calls, gateway: new LiveBidGateway({ baseUrl: "https://example.test", tokenFor: () => Promise.resolve(TOKEN), budget: budget(allow), fetchImpl }) };
  }

  it("sends the documented action with the signer's details", async () => {
    const { calls, gateway: g } = gateway(200, { status: "success" });
    expect(await g.signNda(7, SIGNATURE)).toEqual({ kind: "signed" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.method).toBe("PUT");
    expect(calls[0]?.url.pathname).toBe("/api/projects/0.1/projects/40849013/");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ project_id: 40_849_013, action: "sign_nda", fullname: "Test Signer", address: "1 Sample Street", city: "Sampleton", state: "SP", phone: "+10000000000", country: "Testland" });
  });

  it("counts an NDA already signed as done, and throws any other refusal without the token or the details in it", async () => {
    expect(await gateway(400, { error_code: "ProjectExceptionCodes.PROJECT_NDA_ALREADY_SIGNED" }).gateway.signNda(7, SIGNATURE)).toEqual({ kind: "already_signed" });
    const err = (await gateway(403, { error_code: "SomethingElse", message: "no" }).gateway.signNda(7, SIGNATURE).catch((e: unknown) => e)) as FlnError;
    expect(err).toBeInstanceOf(FlnError);
    expect(err.message + JSON.stringify(err) + String(err.stack)).not.toMatch(new RegExp(`${TOKEN}|Test Signer|Sample Street`));
  });

  it("sends nothing when our own budget is used up", async () => {
    const { calls, gateway: g } = gateway(200, {}, false);
    await expect(g.signNda(7, SIGNATURE)).rejects.toBeInstanceOf(LocalRateLimitError);
    expect(calls).toHaveLength(0);
  });

  it("is only recorded while bids are simulated", async () => {
    const g = new RecordingBidGateway();
    expect(await g.signNda(7, SIGNATURE)).toEqual({ kind: "simulated" });
    expect(g.signed).toEqual([{ accountId: 7, signature: SIGNATURE }]);
  });
});

describe("mail settings", () => {
  const base = { DATABASE_URL: "postgres://u:p@localhost/db", REDIS_URL: "redis://localhost", TOKEN_ENC_KEY: Buffer.alloc(32).toString("base64") };

  it("are off by default", () => {
    expect(loadEnv(base).NDA_ALERT_EMAIL).toEqual([]);
    expect(loadEnv({ ...base, NDA_ALERT_EMAIL: "", SMTP_HOST: "" }).NDA_ALERT_EMAIL).toEqual([]);
  });

  it("take one or several recipients", () => {
    expect(loadEnv({ ...base, SMTP_HOST: "smtp.example.com", SMTP_USERNAME: "a@example.com", SMTP_PASSWORD: "pw", NDA_ALERT_EMAIL: "b@example.com, c@example.com" }).NDA_ALERT_EMAIL).toEqual(["b@example.com", "c@example.com"]);
  });

  it("say at start-up what is missing, by name and never by value", () => {
    for (const [extra, name] of [
      [{ NDA_ALERT_EMAIL: "b@example.com" }, "SMTP_HOST"],
      [{ NDA_ALERT_EMAIL: "b@example.com", SMTP_HOST: "h", SMTP_PASSWORD: "super-secret-pw" }, "SMTP_USERNAME"],
      [{ NDA_ALERT_EMAIL: "b@example.com", SMTP_HOST: "h" }, "SMTP_FROM"],
      [{ NDA_ALERT_EMAIL: "not-an-address" }, "NDA_ALERT_EMAIL"],
    ] as const) {
      let error: unknown;
      try {
        loadEnv({ ...base, ...extra });
      } catch (e) {
        error = e;
      }
      expect(error, name).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).message).toContain(name);
      expect((error as ConfigError).message).not.toContain("super-secret-pw");
    }
  });
});
