import { Router } from "express";
import { idParam } from "../../shared/http/pagination.js";
import { validate } from "../../shared/http/validate.js";
import type { TemplatesController } from "./templates.controller.js";
import { categoryBody, categoryPatch, moveBody, templateBody, templateListQuery, templatePreviewBody } from "./templates.dto.js";

/** Mounted at /accounts/:accountId/template-categories. */
export function categoryRoutes(controller: TemplatesController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.listCategories);
  router.post("/", validate({ body: categoryBody }), controller.createCategory);
  router.post("/defaults", controller.createDefaultCategories);
  router.patch("/:id", validate({ params: idParam, body: categoryPatch }), controller.updateCategory);
  router.post("/:id/move", validate({ params: idParam, body: moveBody }), controller.moveCategory);
  router.delete("/:id", validate({ params: idParam }), controller.deleteCategory);
  return router;
}

/** Mounted at /accounts/:accountId/templates. */
export function templateRoutes(controller: TemplatesController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", validate({ query: templateListQuery }), controller.listTemplates);
  router.post("/", validate({ body: templateBody }), controller.createTemplate);
  router.post("/preview", validate({ body: templatePreviewBody }), controller.previewTemplate);
  router.get("/:id", validate({ params: idParam }), controller.getTemplate);
  router.put("/:id", validate({ params: idParam, body: templateBody }), controller.updateTemplate);
  router.delete("/:id", validate({ params: idParam }), controller.deleteTemplate);
  return router;
}
