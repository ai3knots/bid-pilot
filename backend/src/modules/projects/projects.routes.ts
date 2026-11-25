import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { ProjectsController } from "./projects.controller.js";
import { feedQuery, lookupQuery } from "./projects.dto.js";

/** Mounted at /accounts/:accountId/projects. */
export function projectsRoutes(controller: ProjectsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: feedQuery }), controller.feed);
  router.get("/lookup", validate({ query: lookupQuery }), controller.lookup);
  return router;
}
