import { describe, expect, it } from "vitest";
import { getContext, runWithContext, bindContext } from "../../src/shared/domain/context.js";
import { sanitizeText } from "../../src/shared/domain/sanitize.js";
import { captureLogger } from "../helpers/captureLogger.js";

const SECRET = "SECRET-TOKEN-VALUE-0123456789";

describe("logger redaction", () => {
  it("redacts tokens, passwords, auth headers and connection strings at any depth", () => {
    const log = captureLogger();
    log.logger.info({ token: SECRET }, "top level");
    log.logger.info({ account: { token: SECRET, password: SECRET } }, "nested");
    log.logger.info({ a: { b: { token: SECRET, authorization: SECRET, ciphertext: SECRET } } }, "deep");
    log.logger.info({ req: { headers: { authorization: `Bearer ${SECRET}`, cookie: `sid=${SECRET}` } } }, "request");
    log.logger.info({ DATABASE_URL: `postgres://u:${SECRET}@h/db`, REDIS_URL: `redis://:${SECRET}@h` }, "env");
    expect(log.text()).not.toContain(SECRET);
    expect(log.text()).toContain("[redacted]");
  });
});

describe("log context", () => {
  it("adds correlation fields to every line written inside the context", () => {
    const log = captureLogger();
    runWithContext({ requestId: "r-1" }, () => {
      bindContext({ accountId: 7 });
      log.logger.info("inside");
    });
    log.logger.info("outside");
    const [inside, outside] = log.lines();
    expect(inside).toMatchObject({ requestId: "r-1", accountId: 7 });
    expect(outside).not.toHaveProperty("requestId");
    expect(getContext()).toBeUndefined();
  });

  it("keeps concurrent contexts apart", async () => {
    const seen: string[] = [];
    await Promise.all(
      ["a", "b", "c"].map((id) =>
        runWithContext({ requestId: id }, async () => {
          await new Promise((r) => setTimeout(r, Math.random() * 10));
          seen.push(`${id}:${String(getContext()?.["requestId"])}`);
        }),
      ),
    );
    expect(seen.sort()).toEqual(["a:a", "b:b", "c:c"]);
  });
});

describe("sanitizeText", () => {
  it("strips control characters, collapses whitespace and truncates", () => {
    expect(sanitizeText("Build\u001b[31m a\n\tsite\u0000")).toBe("Build [31m a site");
    expect(sanitizeText("x".repeat(500), 10)).toHaveLength(10);
    expect(sanitizeText(null)).toBe("");
  });
});
