import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { ProjectsController } from "./projects.controller.js";
import { feedQuery } from "./projects.dto.js";

/** Mounted at /accounts/:accountId/projects. */
export function projectsRoutes(controller: ProjectsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: feedQuery }), controller.feed);
  return router;
}
