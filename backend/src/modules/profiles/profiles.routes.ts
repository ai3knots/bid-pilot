import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { ProfilesController } from "./profiles.controller.js";
import { aiMatchBody, descriptionBody, profileIdParam } from "./profiles.dto.js";

/** Mounted at /accounts/:accountId/profiles, behind the auth and account-scope middleware. */
export function profilesRoutes(controller: ProfilesController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.list);
  router.post("/sync", controller.sync);
  router.get("/ai-match", controller.aiMatch);
  router.put("/ai-match", validate({ body: aiMatchBody }), controller.setAiMatch);
  router.put("/:profileId/description", validate({ params: profileIdParam, body: descriptionBody }), controller.setDescription);
  return router;
}
