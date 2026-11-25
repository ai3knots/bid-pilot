import { describe, expect, it } from "vitest";
import { ConfigError, loadEnv } from "../../src/config/env.js";

const valid = {
  DATABASE_URL: "postgres://bidpilot:pw@localhost:5432/bidpilot",
  REDIS_URL: "redis://localhost:6379",
  TOKEN_ENC_KEY: Buffer.alloc(32, 7).toString("base64"),
};

describe("loadEnv", () => {
  it("applies defaults", () => {
    const env = loadEnv(valid);
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.DB_POOL_MAX).toBe(10);
    expect(env.SHUTDOWN_TIMEOUT_MS).toBe(25_000);
  });

  it("coerces numbers from strings", () => {
    expect(loadEnv({ ...valid, PORT: "8080", DB_POOL_MAX: "5" })).toMatchObject({ PORT: 8080, DB_POOL_MAX: 5 });
  });

  it("keeps real bidding off unless BIDS_LIVE is exactly 'true'", () => {
    expect(loadEnv(valid).BIDS_LIVE).toBe(false);
    expect(loadEnv({ ...valid, BIDS_LIVE: "false" }).BIDS_LIVE).toBe(false);
    expect(loadEnv({ ...valid, BIDS_LIVE: "true" }).BIDS_LIVE).toBe(true);
    expect(() => loadEnv({ ...valid, BIDS_LIVE: "yes" })).toThrow(ConfigError);
    expect(() => loadEnv({ ...valid, BIDS_LIVE: "1" })).toThrow(ConfigError);
  });

  it("requires a 32-byte token encryption key and never echoes it", () => {
    const short = Buffer.alloc(16, 9).toString("base64");
    for (const bad of [undefined, short, "not base64 !!"]) {
      try {
        loadEnv({ ...valid, TOKEN_ENC_KEY: bad });
        expect.unreachable();
      } catch (err) {
        expect((err as ConfigError).message).toContain("TOKEN_ENC_KEY");
        expect((err as ConfigError).message).not.toContain(short);
      }
    }
    expect(loadEnv({ ...valid, TOKEN_ENC_KEY_ID: "k2" }).TOKEN_ENC_KEY_ID).toBe("k2");
    expect(() => loadEnv({ ...valid, TOKEN_ENC_KEY_ID: "bad id!" })).toThrow(ConfigError);
  });

  it("treats an empty CORS_ORIGIN (as Compose passes when unset) as not configured", () => {
    expect(loadEnv({ ...valid, CORS_ORIGIN: "" }).CORS_ORIGIN).toBeUndefined();
    expect(loadEnv({ ...valid, CORS_ORIGIN: "http://localhost:5173" }).CORS_ORIGIN).toBe("http://localhost:5173");
    expect(() => loadEnv({ ...valid, CORS_ORIGIN: "not a url" })).toThrow(ConfigError);
  });

  it("defaults the token lifetime to 30 days and the session to 12 hours", () => {
    const env = loadEnv(valid);
    expect(env.FLN_TOKEN_LIFETIME_DAYS).toBe(30);
    expect(env.SESSION_TTL_SECONDS).toBe(43_200);
    expect(env.TRUST_PROXY).toBe(false);
  });

  it("fails fast and lists every problem by variable name", () => {
    try {
      loadEnv({ PORT: "99999" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const message = (err as ConfigError).message;
      expect(message).toContain("DATABASE_URL");
      expect(message).toContain("REDIS_URL");
      expect(message).toContain("PORT");
    }
  });

  it("leaves API_DOCS unset by default (the app decides from NODE_ENV), and accepts true, false or an empty value", () => {
    expect(loadEnv(valid).API_DOCS).toBeUndefined();
    expect(loadEnv({ ...valid, API_DOCS: "" }).API_DOCS).toBeUndefined();
    expect(loadEnv({ ...valid, API_DOCS: "true" }).API_DOCS).toBe(true);
    expect(loadEnv({ ...valid, API_DOCS: "false" }).API_DOCS).toBe(false);
    expect(() => loadEnv({ ...valid, API_DOCS: "yes" })).toThrow(/API_DOCS/);
  });

  it("never echoes a rejected value (connection strings carry passwords)", () => {
    try {
      loadEnv({ ...valid, DATABASE_URL: "mysql://user:hunter2-secret@host/db" });
      expect.unreachable();
    } catch (err) {
      expect((err as ConfigError).message).toContain("DATABASE_URL");
      expect((err as ConfigError).message).not.toContain("hunter2-secret");
    }
  });
});
