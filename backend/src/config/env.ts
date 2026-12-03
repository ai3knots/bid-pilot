import { z } from "zod";

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const postgresUrl = z.string().refine((v) => /^postgres(ql)?:\/\//.test(v), "must start with postgres:// or postgresql://");
const redisUrl = z.string().refine((v) => /^rediss?:\/\//.test(v), "must start with redis:// or rediss://");
const base64Key32 = z.string().refine((v) => {
  try {
    return Buffer.from(v, "base64").length === 32;
  } catch {
    return false;
  }
}, "must be 32 random bytes encoded as base64");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /** Single allowed browser origin (credentials are enabled). Leave unset to disable CORS. */
  CORS_ORIGIN: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(25_000),
  /** Hard safety switch: real bids are impossible unless this is exactly "true" (Phase 3). */
  BIDS_LIVE: bool,

  /** Key that encrypts Freelancer tokens at rest (AES-256-GCM). 32 random bytes, base64. Losing it makes stored tokens unreadable. */
  TOKEN_ENC_KEY: base64Key32,
  /** Identifies the key in each stored token, so a future key rotation can tell old rows from new ones. */
  TOKEN_ENC_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).default("k1"),
  /** Days a personal Freelancer token is valid. 30 per the API documentation; not yet observed. */
  FLN_TOKEN_LIFETIME_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  FLN_BASE: z.string().url().default("https://www.freelancer.com"),
  /**
   * A Freelancer token that belongs to the system, not to any connected account: the shared poller (search and client
   * details) uses it, so polling never spends a person's rate budget or stops when their account does. Only the ingest
   * worker needs it. Unset means the poller falls back to the first active account's token, as before. When it is set and
   * Freelancer rejects it there is no fallback: the poll fails and the admin page says so.
   */
  INGEST_FLN_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(8).optional()),
  /**
   * The day the system token was generated on Freelancer (YYYY-MM-DD, or a date and time). A personal token lasts 30 days from
   * then, so with this the admin page shows the days left and the poller logs a warning before it stops working. Optional: without
   * it the expiry is unknown and the first sign is a rejected poll.
   */
  INGEST_FLN_TOKEN_GENERATED_AT: z.preprocess((v) => (v === "" ? undefined : v), z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional()),

  /** Seconds between polls. Search and project details share a budget of 1000 calls per hour per token, so not below 10. */
  INGEST_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(10).max(300).default(15),
  INGEST_SEARCH_LIMIT: z.coerce.number().int().min(1).max(100).default(50),
  /** Projects per details call (`projects[]=..`). */
  INGEST_DETAILS_BATCH: z.coerce.number().int().min(1).max(50).default(20),
  /** A project older than this when we first see it, or while it waits for details, is no longer worth a bid. */
  INGEST_MAX_PROJECT_AGE_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  INGEST_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** Minimum 35 days so the active monthly allowance window is never deleted. */
  BIDS_RETENTION_DAYS: z.coerce.number().int().min(35).max(3650).default(90),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  /** Skill ids per search call. The docs give no limit; probed live on 2026-11-24: 50, 150 and 400 ids all returned 200. */
  INGEST_SKILLS_PER_QUERY: z.coerce.number().int().min(1).max(400).default(100),
  /** Pages read per search while pages come back full (a burst of updated projects), so a new project is not pushed out unseen. */
  INGEST_SEARCH_MAX_PAGES: z.coerce.number().int().min(1).max(10).default(3),
  /**
   * Ask Freelancer only for projects updated within the age a project is still worth a bid (`from_time`), which keeps every poll
   * small. A project older than INGEST_MAX_PROJECT_AGE_SECONDS is never bid on anyway. "false" asks for the newest projects of any age.
   */
  INGEST_SEARCH_RECENT_ONLY: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Project types to search: "fixed", "hourly" or both. Autobid bids on both types. */
  INGEST_PROJECT_TYPES: z
    .string()
    .default("fixed,hourly")
    .transform((v, ctx) => {
      const parts = [...new Set(v.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))];
      if (!parts.length || !parts.every((p) => p === "fixed" || p === "hourly")) {
        ctx.addIssue({ code: "custom", message: 'must be "fixed", "hourly" or "fixed,hourly"' });
        return z.NEVER;
      }
      return parts;
    }),

  /**
   * Highest allowed similarity (0 to 1) between a new proposal and the account's recent ones (PRD FR-084). Template-built
   * proposals share most of their wording, so a low value blocks bidding with few templates. 0.85 is a starting point to
   * tune against real bids, not a measured value.
   */
  BID_MAX_SIMILARITY: z.coerce.number().min(0.1).max(1).default(0.85),

  /**
   * AI proposals (PRD FR-050). "none" (the default) turns them off, and every bid is then built from templates. The model
   * has no default on purpose: which one to use is a quality and cost decision for you to make from real proposals.
   */
  LLM_PROVIDER: z.enum(["none", "anthropic", "openai", "gemini", "groq"]).default("none"),
  LLM_API_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(8).optional()),
  LLM_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(2).max(100).optional()),
  LLM_TIMEOUT_SECONDS: z.coerce.number().int().min(3).max(120).default(20),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(4000).default(700),
  /** A ceiling on provider calls per hour across all accounts, so a bug or a flood of projects cannot run up a bill. */
  LLM_MAX_CALLS_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(200),

  /**
   * Outgoing email over SMTP, used for the NDA alerts. Only the ingest worker needs these. SMTP_PASSWORD is a secret (for
   * Gmail an "app password"). Port 465 speaks TLS from the start; any other port must upgrade with STARTTLS.
   */
  SMTP_HOST: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).max(200).optional()),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USERNAME: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).max(200).optional()),
  SMTP_PASSWORD: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).max(200).optional()),
  /** The sender address. Defaults to SMTP_USERNAME. */
  SMTP_FROM: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(3).max(200).optional()),
  /** Who is emailed about every new project that requires an NDA (one address, or several separated by commas). Empty: no alerts. */
  NDA_ALERT_EMAIL: z
    .string()
    .default("")
    .transform((v, ctx) => {
      const list = [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))];
      if (!list.every((address) => z.email().safeParse(address).success)) {
        ctx.addIssue({ code: "custom", message: "must be an email address, or several separated by commas" });
        return z.NEVER;
      }
      return list;
    }),
  /** How often the poller asks for NDA projects outside the accounts' skills. Search and details share 1000 calls per hour per token. */
  NDA_ALERT_SEARCH_SECONDS: z.coerce.number().int().min(30).max(3600).default(60),
  /** A project posted longer ago than this is not emailed about. */
  NDA_ALERT_MAX_AGE_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),

  /** Idle lifetime of a login session (sliding). */
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(30 * 86_400).default(12 * 3600),
  /** Idle lifetime of a session when "remember me" is ticked at login. */
  SESSION_REMEMBER_TTL_SECONDS: z.coerce.number().int().min(3600).max(90 * 86_400).default(30 * 86_400),
  /** Set to "true" only behind a reverse proxy you control, so client IPs come from X-Forwarded-For. */
  TRUST_PROXY: bool,
  /** Serve Swagger UI at /api/v1/docs. Unset means on in development and test, off in production. */
  API_DOCS: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["true", "false"]).transform((v) => v === "true").optional()),
});

export type Env = z.infer<typeof schema>;

/** Migrations need only the database, so they run without the token encryption key or Redis. */
const migrationSchema = schema.pick({ NODE_ENV: true, LOG_LEVEL: true, DATABASE_URL: true });
export type MigrationEnv = z.infer<typeof migrationSchema>;

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

/**
 * Validates the environment once at start-up. Error messages name the variable and the rule only, never the value:
 * DATABASE_URL, TOKEN_ENC_KEY and similar variables are secrets.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  // A provider without its key and model would fail on the first bid, not at start-up: say so now, by variable name only.
  const { LLM_PROVIDER, LLM_API_KEY, LLM_MODEL } = parsed.data;
  if (LLM_PROVIDER !== "none") {
    const missing = [LLM_API_KEY ? null : "LLM_API_KEY", LLM_MODEL ? null : "LLM_MODEL"].filter((v): v is string => v !== null);
    if (missing.length) throw new ConfigError(missing.map((name) => `${name}: required when LLM_PROVIDER is "${LLM_PROVIDER}"`));
  }
  // Alerts that cannot be sent would be silent: say at start-up what is missing, by variable name only.
  const { NDA_ALERT_EMAIL, SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM } = parsed.data;
  if (NDA_ALERT_EMAIL.length) {
    const problems: string[] = [];
    if (!SMTP_HOST) problems.push("SMTP_HOST: required when NDA_ALERT_EMAIL is set");
    if (Boolean(SMTP_USERNAME) !== Boolean(SMTP_PASSWORD)) problems.push(`${SMTP_USERNAME ? "SMTP_PASSWORD" : "SMTP_USERNAME"}: SMTP_USERNAME and SMTP_PASSWORD go together`);
    if (!SMTP_FROM && !SMTP_USERNAME) problems.push("SMTP_FROM: required when there is no SMTP_USERNAME");
    if (problems.length) throw new ConfigError(problems);
  }
  return parsed.data;
}

export function loadMigrationEnv(source: Record<string, string | undefined> = process.env): MigrationEnv {
  const parsed = migrationSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  return parsed.data;
}
