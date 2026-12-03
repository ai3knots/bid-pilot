import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { BidsController } from "./bids.controller.js";
import { bidIdParam, bidSettingsBody, exportQuery, historyQuery, placeBidBody, previewBody, projectParams, statsQuery, summaryQuery } from "./bids.dto.js";

/** Mounted at /accounts/:accountId/bids: the bid history (My Projects) and the monthly allowance. */
export function bidsRoutes(controller: BidsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: historyQuery }), controller.history);
  router.get("/allowance", controller.allowance);
  router.get("/summary", validate({ query: summaryQuery }), controller.summary);
  router.get("/stats", validate({ query: statsQuery }), controller.stats);
  router.get("/export", validate({ query: exportQuery }), controller.export);
  router.get("/settings", controller.getSettings);
  router.put("/settings", validate({ body: bidSettingsBody }), controller.updateSettings);
  router.get("/nda-signer", controller.ndaSigner);
  router.get("/:id", validate({ params: bidIdParam }), controller.detail);
  return router;
}

/**
 * Mounted at /accounts/:accountId/projects. `preview-bid` generates a draft and sends nothing (Generate Random Bid, and
 * generating for one skill, both repeatable). `bids` places a bid on a project: Place Bid, a skill link, or Customize.
 */
export function projectBidRoutes(controller: BidsController): Router {
  const router = Router({ mergeParams: true });
  router.post("/:projectId/preview-bid", validate({ params: projectParams, body: previewBody }), controller.preview);
  router.post("/:projectId/bids", validate({ params: projectParams, body: placeBidBody }), controller.place);
  return router;
}
