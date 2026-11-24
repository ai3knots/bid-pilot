import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AutobidController } from "./autobid.controller.js";
import { autobidBody } from "./autobid.dto.js";

/** Mounted at /accounts/:accountId/autobid. */
export function autobidRoutes(controller: AutobidController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.get);
  router.put("/", validate({ body: autobidBody }), controller.update);
  return router;
}
