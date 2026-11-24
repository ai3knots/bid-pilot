import { Router, type RequestHandler } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AdminController } from "./admin.controller.js";
import { activateBody, clearQuery } from "./admin.dto.js";

/** Mounted at /admin, behind the session check; `admin` additionally requires the admin role. */
export function adminRoutes(controller: AdminController, admin: RequestHandler): Router {
  const router = Router();
  router.use(admin);
  router.get("/kill-switch", controller.killSwitch);
  router.put("/kill-switch", validate({ body: activateBody }), controller.activate);
  router.delete("/kill-switch", validate({ query: clearQuery }), controller.clear);
  return router;
}
