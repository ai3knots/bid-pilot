import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { BidsController } from "./bids.controller.js";
import { historyQuery, previewParams } from "./bids.dto.js";

/** Mounted at /accounts/:accountId/bids: the bid history (My Projects) and the monthly allowance. */
export function bidsRoutes(controller: BidsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: historyQuery }), controller.history);
  router.get("/allowance", controller.allowance);
  return router;
}

/** Mounted at /accounts/:accountId/projects: what would be bid on a project. Read-only, sends nothing. */
export function previewRoutes(controller: BidsController): Router {
  const router = Router({ mergeParams: true });
  router.post("/:projectId/preview-bid", validate({ params: previewParams }), controller.preview);
  return router;
}
