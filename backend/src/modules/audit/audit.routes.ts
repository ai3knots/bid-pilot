import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AuditController } from "./audit.controller.js";
import { activityQuery } from "./audit.dto.js";

/** Mounted at /accounts/:accountId/activity: what happened on the account, worded for people. */
export function activityRoutes(controller: AuditController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: activityQuery }), controller.activity);
  return router;
}
