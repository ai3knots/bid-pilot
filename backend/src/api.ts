import { Router, type Request, type RequestHandler } from "express";
import type { Container } from "./container.js";
import { buildOpenApi, catalog, docsRoutes, type DocMount } from "./docs/index.js";
import { AccountsController, accountScope, accountsRoutes } from "./modules/accounts/index.js";
import { AdminController, adminRoutes, requireAdmin } from "./modules/admin/index.js";
import { AuditController, activityRoutes, recordChanges } from "./modules/audit/index.js";
import { BidsController, bidsRoutes, projectBidRoutes } from "./modules/bids/index.js";
import { AiTemplatesController, aiTemplatesRoutes } from "./modules/ai-templates/index.js";
import { AuthController, SESSION_COOKIE, authRoutes, requireAuth } from "./modules/auth/index.js";
import { AutobidController, autobidRoutes } from "./modules/autobid/index.js";
import { FiltersController, filtersRoutes } from "./modules/filters/index.js";
import { MetaController, metaRoutes } from "./modules/meta/index.js";
import { NotificationsController, notificationsRoutes } from "./modules/notifications/index.js";
import { PricingController, pricingRoutes } from "./modules/pricing/index.js";
import { ProfilesController, profilesRoutes } from "./modules/profiles/index.js";
import { ProjectsController, projectsRoutes } from "./modules/projects/index.js";
import { SetupChecksController, setupChecksRoutes } from "./modules/setup-checks/index.js";
import { SkillSetsController, skillSetsRoutes } from "./modules/skill-sets/index.js";
import { SkillsController, skillsRoutes } from "./modules/skills/index.js";
import { TemplatesController, categoryRoutes, templateRoutes } from "./modules/templates/index.js";

/** A router, where it is mounted, and the middleware in front of it. The docs are generated from the same list. */
export interface ApiMount extends DocMount {
  before: RequestHandler[];
  /** Mounted ahead of the session check (login and logout). */
  beforeSession?: boolean;
}

/**
 * Everything under /api/v1, in mounting order. Login and logout sit ahead of the session check; everything else is
 * behind it, and everything under /accounts/:accountId is also behind the ownership check (404 for another user's account).
 */
export function apiMounts(container: Container): ApiMount[] {
  const { env, services } = container;
  const scope = accountScope(services.accounts);
  const templates = new TemplatesController(services.templates);
  const bids = new BidsController(services.bids, services.manualBids);
  const admin = requireAdmin(services.users);
  const authenticated = requireAuth(services.auth);
  const cookies = { secure: env.NODE_ENV === "production", maxAgeSeconds: env.SESSION_TTL_SECONDS, rememberMaxAgeSeconds: env.SESSION_REMEMBER_TTL_SECONDS };

  /** `record` names the resource whose successful changes are written to the activity log ("template" gives "template.created"). */
  const account = (tag: string, segment: string, router: Router, record?: { resource: string; ignore?: (req: Request) => boolean }): ApiMount => ({
    path: `/accounts/:accountId/${segment}`,
    tag,
    router,
    access: "session",
    before: record ? [scope, recordChanges(services.audit, record.resource, record.ignore ? { ignore: record.ignore } : {})] : [scope],
  });
  // Calls that look like changes but only compute something, and the ones the service already records itself.
  const notAChange = (req: Request): boolean => req.method === "POST" && (req.path === "/preview" || req.path === "/wizard" || req.path === "/sync");
  const bulk = (req: Request): boolean => req.method === "PATCH" && (req.path === "/" || req.path === "");

  return [
    // Mixed access: the catalog marks login and logout public; the routes inside add the session check themselves.
    { path: "/auth", tag: "Auth", router: authRoutes(new AuthController(services.auth, cookies), authenticated), access: "session", before: [], beforeSession: true },
    { path: "/accounts", tag: "Accounts", router: accountsRoutes(new AccountsController(services.accounts), scope, admin), access: "session", before: [] },
    account("Skills", "skills", skillsRoutes(new SkillsController(services.skills)), { resource: "skill", ignore: (req) => notAChange(req) || bulk(req) }),
    account("Skill sets", "skill-sets", skillSetsRoutes(new SkillSetsController(services.skillSets)), { resource: "skill_set" }),
    account("Templates", "template-categories", categoryRoutes(templates), { resource: "template_category" }),
    account("Templates", "templates", templateRoutes(templates), { resource: "template", ignore: notAChange }),
    account("AI templates", "ai-templates", aiTemplatesRoutes(new AiTemplatesController(services.aiTemplates)), { resource: "ai_template", ignore: notAChange }),
    account("Autobid", "autobid", autobidRoutes(new AutobidController(services.autobid))),
    account("Activity", "activity", activityRoutes(new AuditController(services.audit))),
    account("Setup checks", "setup-checks", setupChecksRoutes(new SetupChecksController(services.setupChecks))),
    // The profiles service records its own audit entries (a sync and a switch are not "a thing created or deleted").
    account("Profiles", "profiles", profilesRoutes(new ProfilesController(services.profiles))),
    account("Filters", "filters", filtersRoutes(new FiltersController(services.filters))),
    account("Pricing", "pricing", pricingRoutes(new PricingController(services.pricing))),
    account("Projects and bids", "projects", projectsRoutes(new ProjectsController(services.projects))),
    account("Projects and bids", "projects", projectBidRoutes(bids)),
    account("Projects and bids", "bids", bidsRoutes(bids)),
    { path: "/meta", tag: "Reference lists", router: metaRoutes(new MetaController()), access: "session", before: [] },
    { path: "/events", tag: "Events", router: notificationsRoutes(new NotificationsController(container.sse)), access: "session", before: [] },
    { path: "/admin", tag: "Admin", router: adminRoutes(new AdminController(services.admin), admin), access: "admin", before: [] },
  ];
}

export function buildApiRouter(container: Container): Router {
  const { env, services } = container;
  const api = Router();
  const mounts = apiMounts(container);

  // The documentation needs no session: it describes the API and holds no data. It is off in production unless asked for.
  if (env.API_DOCS ?? (env.NODE_ENV !== "production")) {
    const built = buildOpenApi(mounts, catalog, {
      title: "BidPilot API",
      version: "0.1.0",
      description: [
        "Internal API for BidPilot. Every response is `{ data, meta }`; every failure is `{ error: { code, message, details?, requestId } }`.",
        "",
        "**To try it:** call `POST /auth/login` below (the browser then keeps the session cookie), then use any other operation.",
        "",
        container.env.BIDS_LIVE
          ? "**Real bids are enabled on this server (`BIDS_LIVE=true`).** Placing a bid here sends it to Freelancer."
          : "Real bids are off on this server (`BIDS_LIVE` is not true): placing a bid only records it as `simulated`.",
        "",
        "Responses are described in words; the services do not publish response schemas yet.",
      ].join("\n"),
      sessionCookie: SESSION_COOKIE,
    });
    api.use("/docs", docsRoutes(built.document));
  }

  const authenticated = requireAuth(services.auth);
  let sessionChecked = false;
  for (const mount of mounts) {
    if (!mount.beforeSession && !sessionChecked) {
      api.use(authenticated);
      sessionChecked = true;
    }
    api.use(mount.path, ...mount.before, mount.router);
  }
  return api;
}
