import { Router } from "express";
import { idParam } from "../../shared/http/pagination.js";
import { validate } from "../../shared/http/validate.js";
import type { AiTemplatesController } from "./aiTemplates.controller.js";
import { aiTemplateBody, aiTemplateListQuery, wizardBody } from "./aiTemplates.dto.js";

/** Mounted at /accounts/:accountId/ai-templates. */
export function aiTemplatesRoutes(controller: AiTemplatesController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: aiTemplateListQuery }), controller.list);
  router.post("/", validate({ body: aiTemplateBody }), controller.create);
  router.post("/wizard", validate({ body: wizardBody }), controller.wizard);
  router.get("/:id", validate({ params: idParam }), controller.get);
  router.put("/:id", validate({ params: idParam, body: aiTemplateBody }), controller.update);
  router.delete("/:id", validate({ params: idParam }), controller.remove);
  return router;
}
