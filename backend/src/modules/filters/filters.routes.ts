import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { FiltersController } from "./filters.controller.js";
import { filterBody, filterKindParam, filterPatch } from "./filters.dto.js";

/** Mounted at /accounts/:accountId/filters. `kind` is "bid" (eligibility) or "ai" (AI versus basic bid). */
export function filtersRoutes(controller: FiltersController): Router {
  const router = Router({ mergeParams: true });
  router.get("/:kind", validate({ params: filterKindParam }), controller.get);
  router.put("/:kind", validate({ params: filterKindParam, body: filterBody }), controller.replace);
  router.patch("/:kind", validate({ params: filterKindParam, body: filterPatch }), controller.patch);
  return router;
}
