import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { SkillsController } from "./skills.controller.js";
import { addSkillBody, bulkSkillsBody, catalogQuery, priorityBody, skillIdParam, updateSkillBody } from "./skills.dto.js";

/** Mounted at /accounts/:accountId/skills, behind the auth and account-scope middleware. */
export function skillsRoutes(controller: SkillsController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.list);
  router.get("/catalog", validate({ query: catalogQuery }), controller.catalog);
  router.post("/", validate({ body: addSkillBody }), controller.add);
  router.post("/sync", controller.sync);
  router.put("/priority", validate({ body: priorityBody }), controller.setPriority);
  router.delete("/priority", controller.resetPriority);
  router.patch("/", validate({ body: bulkSkillsBody }), controller.bulkUpdate);
  router.patch("/:skillId", validate({ params: skillIdParam, body: updateSkillBody }), controller.update);
  router.delete("/:skillId", validate({ params: skillIdParam }), controller.remove);
  return router;
}
