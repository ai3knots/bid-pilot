import { Router } from "express";
import type { Container } from "./container.js";
import { AccountsController, accountScope, accountsRoutes } from "./modules/accounts/index.js";
import { AdminController, adminRoutes, requireAdmin } from "./modules/admin/index.js";
import { BidsController, bidsRoutes, projectBidRoutes } from "./modules/bids/index.js";
import { AiTemplatesController, aiTemplatesRoutes } from "./modules/ai-templates/index.js";
import { AuthController, authRoutes, requireAuth } from "./modules/auth/index.js";
import { AutobidController, autobidRoutes } from "./modules/autobid/index.js";
import { FiltersController, filtersRoutes } from "./modules/filters/index.js";
import { NotificationsController, notificationsRoutes } from "./modules/notifications/index.js";
import { PricingController, pricingRoutes } from "./modules/pricing/index.js";
import { ProjectsController, projectsRoutes } from "./modules/projects/index.js";
import { SkillSetsController, skillSetsRoutes } from "./modules/skill-sets/index.js";
import { SkillsController, skillsRoutes } from "./modules/skills/index.js";
import { TemplatesController, categoryRoutes, templateRoutes } from "./modules/templates/index.js";

/**
 * The versioned API (/api/v1). Login and logout are public; everything else sits behind the session check, and
 * everything under /accounts/:accountId is also behind the ownership check (404 for another user's account).
 */
export function buildApiRouter(container: Container): Router {
  const { env, services } = container;
  const api = Router();

  const authenticated = requireAuth(services.auth);
  api.use(
    "/auth",
    authRoutes(new AuthController(services.auth, { secure: env.NODE_ENV === "production", maxAgeSeconds: env.SESSION_TTL_SECONDS }), authenticated),
  );

  api.use(authenticated);
  const scope = accountScope(services.accounts);

  api.use("/accounts", accountsRoutes(new AccountsController(services.accounts), scope));
  api.use("/accounts/:accountId/skills", scope, skillsRoutes(new SkillsController(services.skills)));
  api.use("/accounts/:accountId/skill-sets", scope, skillSetsRoutes(new SkillSetsController(services.skillSets)));
  const templates = new TemplatesController(services.templates);
  api.use("/accounts/:accountId/template-categories", scope, categoryRoutes(templates));
  api.use("/accounts/:accountId/templates", scope, templateRoutes(templates));
  api.use("/accounts/:accountId/ai-templates", scope, aiTemplatesRoutes(new AiTemplatesController(services.aiTemplates)));
  api.use("/accounts/:accountId/autobid", scope, autobidRoutes(new AutobidController(services.autobid)));
  api.use("/accounts/:accountId/filters", scope, filtersRoutes(new FiltersController(services.filters)));
  api.use("/accounts/:accountId/pricing", scope, pricingRoutes(new PricingController(services.pricing)));
  api.use("/accounts/:accountId/projects", scope, projectsRoutes(new ProjectsController(services.projects)));
  const bids = new BidsController(services.bids, services.manualBids);
  api.use("/accounts/:accountId/projects", scope, projectBidRoutes(bids));
  api.use("/accounts/:accountId/bids", scope, bidsRoutes(bids));
  api.use("/events", notificationsRoutes(new NotificationsController(container.sse)));
  api.use("/admin", adminRoutes(new AdminController(services.admin), requireAdmin(services.users)));

  return api;
}
