import type { Redis } from "ioredis";
import type pg from "pg";
import type { Env } from "./config/env.js";
import { FLN_RATE_LIMITS } from "./config/limits.js";
import { TokenVault } from "./infra/crypto/tokenVault.js";
import { createDb, type Db } from "./infra/db/client.js";
import { createPool } from "./infra/db/pool.js";
import { LiveBidGateway, RecordingBidGateway, type BidGateway } from "./infra/freelancer/bidGateway.js";
import { fetchCategories } from "./infra/freelancer/categoriesApi.js";
import { RateLimitedReader } from "./infra/freelancer/rateLimited.js";
import { createReaderFactory, type ReaderFactory } from "./infra/freelancer/reader.js";
import { createLlmGateway } from "./infra/llm/factory.js";
import type { LlmGateway } from "./infra/llm/gateway.js";
import type { Closer } from "./infra/http/shutdown.js";
import { createLogger, type Logger } from "./infra/logging/logger.js";
import { SmtpMailer, type Mailer } from "./infra/mail/mailer.js";
import { BidQueue } from "./infra/queue/bidQueue.js";
import { AttemptLimiter } from "./infra/redis/attemptLimiter.js";
import { BidCoordinator } from "./infra/redis/bidCoordinator.js";
import { createRedis } from "./infra/redis/connections.js";
import { EventBus } from "./infra/redis/eventBus.js";
import { IdempotencyStore } from "./infra/redis/idempotency.js";
import { JsonCache } from "./infra/redis/jsonCache.js";
import { KillSwitch } from "./infra/redis/killSwitch.js";
import { RateBudget } from "./infra/redis/rateBudget.js";
import { SessionStore } from "./infra/redis/sessionStore.js";
import { TwoFactorChallenges } from "./infra/redis/twoFactorChallenges.js";
import { AccountsRepository, AccountsService } from "./modules/accounts/index.js";
import { AdminService, describeSystemToken } from "./modules/admin/index.js";
import { AiTemplatesRepository, AiTemplatesService } from "./modules/ai-templates/index.js";
import { AuditRepository, AuditService } from "./modules/audit/index.js";
import { AuthService } from "./modules/auth/index.js";
import { AutobidRepository, AutobidService } from "./modules/autobid/index.js";
import { BidFeedEnricher, BidPlanner, BidSender, BidsRepository, BidsService, ExternalBidImporter, ManualBidService } from "./modules/bids/index.js";
import { FiltersRepository, FiltersService } from "./modules/filters/index.js";
import { HealthService } from "./modules/health/index.js";
import { IngestRepository, IngestService, type DecisionListener, type IngestSettings } from "./modules/ingest/index.js";
import { MatchingRepository, MatchingService } from "./modules/matching/index.js";
import { NdaAlertService, NdaAlertsRepository } from "./modules/nda-alerts/index.js";
import { NotificationService, SseHub } from "./modules/notifications/index.js";
import { Orchestrator } from "./modules/orchestrator/index.js";
import { PricingRepository, PricingService } from "./modules/pricing/index.js";
import { ProfilesRepository, ProfilesService } from "./modules/profiles/index.js";
import { buildProjectReport } from "./modules/matching/index.js";
import { ProjectsRepository, ProjectsService } from "./modules/projects/index.js";
import { SetupChecksService } from "./modules/setup-checks/index.js";
import { SkillSetsRepository, SkillSetsService } from "./modules/skill-sets/index.js";
import { SkillsRepository, SkillsService } from "./modules/skills/index.js";
import { TemplatesRepository, TemplatesService } from "./modules/templates/index.js";
import { UsersRepository, UsersService } from "./modules/users/index.js";
import { createLifecycle, type Lifecycle } from "./shared/domain/lifecycle.js";
import type { Rng } from "./shared/domain/random.js";

export interface Services {
  users: UsersService;
  auth: AuthService;
  audit: AuditService;
  accounts: AccountsService;
  skills: SkillsService;
  skillSets: SkillSetsService;
  templates: TemplatesService;
  aiTemplates: AiTemplatesService;
  autobid: AutobidService;
  filters: FiltersService;
  pricing: PricingService;
  projects: ProjectsService;
  matching: MatchingService;
  ingest: IngestService;
  bids: BidsService;
  manualBids: ManualBidService;
  setupChecks: SetupChecksService;
  profiles: ProfilesService;
  externalBids: ExternalBidImporter;
  notifications: NotificationService;
  admin: AdminService;
  /** Present only in a process given NDA_ALERT_EMAIL and the SMTP settings (the ingest worker). */
  ndaAlerts: NdaAlertService | undefined;
}

export interface Container {
  env: Env;
  logger: Logger;
  pool: pg.Pool;
  db: Db;
  redis: Redis;
  lifecycle: Lifecycle;
  health: HealthService;
  services: Services;
  rateBudget: RateBudget;
  ingestSettings: IngestSettings;
  killSwitch: KillSwitch;
  coordinator: BidCoordinator;
  /** The only way a bid can leave BidPilot: a recorder unless BIDS_LIVE is exactly "true". */
  gateway: BidGateway;
  /** Open server-sent-event streams (PRD FR-132). Only the API process serves them. */
  sse: SseHub;
  /** Present only in processes that schedule or run bid jobs (the ingest, bid and ops workers). */
  bidding?: { queue: BidQueue; orchestrator: Orchestrator };
  /** Resources in the order they must be closed: queues first, then Redis, then the database pool. */
  closers: Closer[];
}

export interface ContainerOverrides {
  logger?: Logger;
  /** Tests inject a fake Freelancer here. Production uses the real read-only client. */
  readers?: ReaderFactory;
  /** Tests inject a recorder or a fake gateway. */
  gateway?: BidGateway;
  /** Tests inject a mailbox. Production builds an SMTP mailer from SMTP_HOST. */
  mailer?: Mailer;
  /** Tests inject a scripted language model. Production builds one from LLM_PROVIDER (none by default). */
  llm?: LlmGateway;
  /** Receives every project that passes both matching stages, in addition to the orchestrator when it is present. */
  listener?: DecisionListener;
  /** Tests run the services against a fixed clock. */
  now?: () => Date;
  rng?: Rng;
  /** Build the bid queue and orchestrator. The API does not need them; the workers do. */
  bidding?: boolean;
}

/**
 * Composition root: the only place that wires concrete infrastructure to services, by hand (no DI framework).
 * Every entrypoint builds its own container; tests build one against Testcontainers.
 */
export function createContainer(env: Env, service: string, overrides: ContainerOverrides = {}): Container {
  const logger = overrides.logger ?? createLogger({ level: env.LOG_LEVEL, service, pretty: env.NODE_ENV === "development" });
  const pool = createPool({ connectionString: env.DATABASE_URL, max: env.DB_POOL_MAX, applicationName: `bidpilot-${service}` });
  pool.on("error", (err: Error) => logger.error({ err }, "idle postgres client error"));
  const db = createDb(pool);
  const redis = createRedis({ url: env.REDIS_URL, name: `bidpilot-${service}`, logger });
  const lifecycle = createLifecycle();
  const now = overrides.now;
  const clock = now ? { now } : {};

  const health = new HealthService(
    [
      { name: "postgres", check: async () => void (await pool.query("SELECT 1")) },
      { name: "redis", check: async () => void (await redis.ping()) },
    ],
    lifecycle,
  );

  const vault = new TokenVault(env.TOKEN_ENC_KEY, env.TOKEN_ENC_KEY_ID);
  const readers = overrides.readers ?? createReaderFactory(env.FLN_BASE);
  // Counts our own calls per token, and tightens a bucket when Freelancer publishes a lower limit than the measured one.
  const rateBudget = new RateBudget(redis, FLN_RATE_LIMITS, undefined, { learn: true });
  // The poller's own Freelancer client, only in a process that was given INGEST_FLN_TOKEN (the ingest worker). Its calls are
  // counted under their own subject, so polling never spends a connected account's budget.
  const systemReader = env.INGEST_FLN_TOKEN ? new RateLimitedReader(readers(env.INGEST_FLN_TOKEN), rateBudget, "system:ingest") : undefined;
  const killSwitch = new KillSwitch(redis);
  const coordinator = new BidCoordinator(redis);
  const limiter = new AttemptLimiter(redis);
  const ingestSettings: IngestSettings = {
    pollIntervalSeconds: env.INGEST_POLL_INTERVAL_SECONDS,
    searchLimit: env.INGEST_SEARCH_LIMIT,
    detailsBatch: env.INGEST_DETAILS_BATCH,
    maxProjectAgeSeconds: env.INGEST_MAX_PROJECT_AGE_SECONDS,
    retentionDays: env.INGEST_RETENTION_DAYS,
    skillsPerQuery: env.INGEST_SKILLS_PER_QUERY,
    searchMaxPages: env.INGEST_SEARCH_MAX_PAGES,
    recentOnly: env.INGEST_SEARCH_RECENT_ONLY,
    projectTypes: env.INGEST_PROJECT_TYPES,
  };

  const audit = new AuditService(db, new AuditRepository(), logger, now);
  const users = new UsersService(db, new UsersRepository());
  const auth = new AuthService(users, new SessionStore(redis, env.SESSION_TTL_SECONDS), limiter, audit, { rememberTtlSeconds: env.SESSION_REMEMBER_TTL_SECONDS }, { challenges: new TwoFactorChallenges(redis), vault, ...(now ? { now: () => now().getTime() } : {}) });

  // Accounts and skills need each other: connecting an account stores its profile skills, and syncing skills reads
  // through the account's token. The sink below is bound once skills exist.
  const late: { skills?: SkillsService } = {};
  const accounts = new AccountsService({
    db,
    repo: new AccountsRepository(),
    vault,
    readers,
    audit,
    logger,
    tokenLifetimeDays: env.FLN_TOKEN_LIFETIME_DAYS,
    ...clock,
    // Every call made with an account's token counts against that token's measured Freelancer budget.
    limitReader: (reader, accountId) => new RateLimitedReader(reader, rateBudget, `account:${accountId}`),
    // Repeated 403s on an account's reads (Freelancer: suspended) restrict it instead of failing for ever.
    forbiddenCounter: limiter,
    skills: {
      applyProfileSkills: (accountId, skills) => {
        if (!late.skills) throw new Error("skills service is not initialised");
        return late.skills.applyProfileSkills(accountId, skills);
      },
    },
  });
  const skills = new SkillsService(db, new SkillsRepository(), accounts, audit, { cache: new JsonCache(redis), limiter });
  late.skills = skills;

  const filters = new FiltersService(db, new FiltersRepository(), audit);
  // Freelancer's skill-to-category list, read with the person's own token through the rate-limited reader (never by the poller).
  const pricing = new PricingService(db, new PricingRepository(), audit, { load: async (accountId) => fetchCategories(await accounts.readerFor(accountId)) }, now);
  const templates = new TemplatesService(db, new TemplatesRepository(), skills);
  const autobid = new AutobidService(db, new AutobidRepository(), audit, now);
  const projects = new ProjectsService(db, new ProjectsRepository());
  const matching = new MatchingService(db, new MatchingRepository(), accounts, skills, filters);
  const bidsRepo = new BidsRepository();
  const aiTemplates = new AiTemplatesService(db, new AiTemplatesRepository(), skills);
  // AI proposals are off unless a provider is configured; a bid then simply comes from templates.
  const llm = overrides.llm ?? createLlmGateway(env);
  const planner = new BidPlanner(db, bidsRepo, accounts, skills, templates, pricing, aiTemplates, matching, {
    maxSimilarity: env.BID_MAX_SIMILARITY,
    llm,
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    maxLlmCallsPerHour: env.LLM_MAX_CALLS_PER_HOUR,
    callLimiter: limiter,
    ...clock,
  });
  const bids = new BidsService(db, bidsRepo, planner, projects, matching, audit, now);
  // The account's Freelancer profiles: a bid is linked to one by skill, and autobid can ask the AI whether a project fits one.
  const profiles = new ProfilesService(db, new ProfilesRepository(), accounts, skills, audit, { llm, maxLlmCallsPerHour: env.LLM_MAX_CALLS_PER_HOUR, limiter, ...clock });
  bids.bindProfiles(profiles);
  // The plan's remaining bids as Freelancer reports them (read every quarter of an hour), used in place of the local count.
  bids.bindStanding(accounts);
  // The feed shows a suggested price and AI eligibility; both need modules the projects module must not import.
  const clockNow = now ?? (() => new Date());
  projects.bindEnricher(new BidFeedEnricher(planner, matching, clockNow));
  // Project Report checklist: re-check against current filters + template coverage.
  projects.bindReporter({
    build: async (accountId, item) => {
      const [bidProfile, aiProfile, basicTemplateSkillIds, aiTemplateSkillIds] = await Promise.all([
        matching.profileFor(accountId, "bid"),
        matching.profileFor(accountId, "ai"),
        templates.skillIdsWithTemplates(accountId),
        aiTemplates.skillIdsWithTemplates(accountId),
      ]);
      return buildProjectReport({
        project: item.project,
        client: item.client,
        bidProfile,
        aiProfile,
        basicTemplateSkillIds,
        aiTemplateSkillIds,
        now: clockNow(),
        maxAgeSeconds: env.INGEST_MAX_PROJECT_AGE_SECONDS,
      });
    },
  });

  // The one place the "no real bid unless BIDS_LIVE=true" rule is enforced: a recorder, unless explicitly switched on.
  const gateway: BidGateway =
    overrides.gateway ?? (env.BIDS_LIVE ? new LiveBidGateway({ baseUrl: env.FLN_BASE, tokenFor: (id) => accounts.revealToken(id), budget: rateBudget }) : new RecordingBidGateway());

  // Telling people what happened: the event bus carries it from whichever process noticed to the API process that holds
  // their open pages. A bid is sent by one shared sender, whether autobid or a person asked for it.
  const eventBus = new EventBus(redis, logger);
  const notifications = new NotificationService(eventBus, accounts, projects, logger);
  const sender = new BidSender(gateway, bids, accounts, autobid, limiter, audit, now);
  const manualBids = new ManualBidService({ bids, planner, projects, matching, sender, coordinator, idempotency: new IdempotencyStore(redis), audit, logger, events: notifications, ...(overrides.rng ? { rng: overrides.rng } : {}) });

  const closers: Closer[] = [{ name: "event-bus", close: () => eventBus.close() }];
  let bidding: Container["bidding"];
  if (overrides.bidding) {
    // BullMQ needs a connection that never aborts blocking commands; it gets its own.
    const queueRedis = createRedis({ url: env.REDIS_URL, name: `bidpilot-${service}-queue`, logger, forWorkers: true });
    const queue = new BidQueue(queueRedis);
    const orchestrator = new Orchestrator({
      accounts,
      autobid,
      bids,
      matching,
      projects,
      sender,
      kill: killSwitch,
      coordinator,
      queue,
      audit,
      matcher: profiles,
      events: notifications,
      logger,
      maxProjectAgeSeconds: ingestSettings.maxProjectAgeSeconds,
      ...clock,
      ...(overrides.rng ? { rng: overrides.rng } : {}),
    });
    bidding = { queue, orchestrator };
    closers.push({ name: "bid-queue", close: () => queue.close() }, { name: "queue-redis", close: async () => void (await queueRedis.quit()) });
  }

  // A match is announced to the user, and (in the processes that bid) scheduled as a bid. One listener failing must not
  // stop the others: the decision is already stored, and the reconciler repairs anything a listener missed.
  const listeners: DecisionListener[] = [...(bidding ? [bidding.orchestrator] : []), notifications, ...(overrides.listener ? [overrides.listener] : [])];
  const listener: DecisionListener = {
    onWouldBid: async (events) => {
      for (const l of listeners) await l.onWouldBid(events).catch((err: unknown) => logger.error({ err }, "a decision listener failed"));
    },
    onProjectsUpdated: async (projectIds) => {
      for (const l of listeners) {
        if (!l.onProjectsUpdated) continue;
        await l.onProjectsUpdated(projectIds).catch((err: unknown) => logger.error({ err }, "a project-update listener failed"));
      }
    },
  };

  // Email about NDA projects: on only where someone to tell and a way to send are both configured.
  const mailer =
    overrides.mailer ??
    (env.SMTP_HOST ? new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, username: env.SMTP_USERNAME, password: env.SMTP_PASSWORD, from: env.SMTP_FROM ?? env.SMTP_USERNAME ?? "" }) : undefined);
  const ndaAlerts =
    mailer && env.NDA_ALERT_EMAIL.length
      ? new NdaAlertService({ db, repo: new NdaAlertsRepository(), mailer, settings: { recipients: env.NDA_ALERT_EMAIL, searchEverySeconds: env.NDA_ALERT_SEARCH_SECONDS, maxAgeMinutes: env.NDA_ALERT_MAX_AGE_MINUTES }, logger, ...clock })
      : undefined;
  // A send under way is let finish before the database closes.
  if (ndaAlerts) closers.unshift({ name: "nda-alerts", close: () => ndaAlerts.idle() });

  const ingest = new IngestService({
    db,
    repo: new IngestRepository(),
    accounts,
    matching,
    projects,
    settings: ingestSettings,
    logger,
    systemReader,
    listener,
    watch: ndaAlerts,
    ...clock,
  });

  const services: Services = {
    ndaAlerts,
    users,
    auth,
    audit,
    accounts,
    skills,
    skillSets: new SkillSetsService(db, new SkillSetsRepository(), skills),
    templates,
    aiTemplates,
    autobid,
    filters,
    pricing,
    projects,
    matching,
    ingest,
    bids,
    manualBids,
    setupChecks: new SetupChecksService(skills, templates, aiTemplates),
    profiles,
    externalBids: new ExternalBidImporter(db, bidsRepo, accounts, logger, profiles, audit, clockNow),
    notifications,
    admin: new AdminService(killSwitch, accounts, audit, {
      users,
      // Disabling or resetting someone ends their sessions and closes the live streams they already have open.
      sessions: {
        endAll: async (userId) => {
          await auth.revokeSessions(userId);
          await notifications.endStreams(userId);
        },
      },
      poller: async () => {
        // The newest poll that reached Freelancer says whose token it used and how that went.
        const last = (await ingest.recentRuns(30)).find((r) => r.tokenSource !== null);
        const code = last?.errorCode ?? null;
        return {
          source: last?.tokenSource ?? null,
          lastPollAt: last ? last.startedAt.toISOString() : null,
          lastOutcome: last?.outcome ?? null,
          lastErrorCode: code,
          rejected: last?.tokenSource === "system" && (code === "HTTP_401" || code === "HTTP_403"),
          systemToken: describeSystemToken(env.INGEST_FLN_TOKEN_GENERATED_AT, env.FLN_TOKEN_LIFETIME_DAYS, clockNow()),
        };
      },
    }),
  };

  return {
    env,
    logger,
    pool,
    db,
    redis,
    lifecycle,
    health,
    services,
    rateBudget,
    ingestSettings,
    killSwitch,
    coordinator,
    gateway,
    sse: new SseHub(notifications),
    ...(bidding ? { bidding } : {}),
    closers: [
      ...closers,
      { name: "redis", close: async () => void (await redis.quit()) },
      { name: "postgres", close: () => pool.end() },
    ],
  };
}
