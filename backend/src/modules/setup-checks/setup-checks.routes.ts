import { Router } from "express";
import type { SetupChecksController } from "./setup-checks.controller.js";

/** Mounted at /accounts/:accountId/setup-checks. */
export function setupChecksRoutes(controller: SetupChecksController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.check);
  return router;
}
