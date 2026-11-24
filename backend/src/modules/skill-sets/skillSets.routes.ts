import { Router } from "express";
import { idParam } from "../../shared/http/pagination.js";
import { validate } from "../../shared/http/validate.js";
import type { SkillSetsController } from "./skillSets.controller.js";
import { skillSetBody, skillSetListQuery } from "./skillSets.dto.js";

/** Mounted at /accounts/:accountId/skill-sets. */
export function skillSetsRoutes(controller: SkillSetsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: skillSetListQuery }), controller.list);
  router.post("/", validate({ body: skillSetBody }), controller.create);
  router.get("/:id", validate({ params: idParam }), controller.get);
  router.put("/:id", validate({ params: idParam, body: skillSetBody }), controller.update);
  router.delete("/:id", validate({ params: idParam }), controller.remove);
  return router;
}
