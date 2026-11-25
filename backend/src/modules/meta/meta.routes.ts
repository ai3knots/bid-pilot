import { Router } from "express";
import type { MetaController } from "./meta.controller.js";

/** Mounted at /meta, behind the session check. Lists that do not depend on any account. */
export function metaRoutes(controller: MetaController): Router {
  const router = Router();
  router.get("/catalogs", controller.catalogs);
  return router;
}
