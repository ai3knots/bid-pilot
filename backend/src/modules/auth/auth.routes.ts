import { Router, type RequestHandler } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AuthController } from "./auth.controller.js";
import { changePasswordBody, loginBody } from "./auth.dto.js";

/** `requireAuth` is passed in so this file stays free of wiring. Login is the only public route. */
export function authRoutes(controller: AuthController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.post("/login", validate({ body: loginBody }), controller.login);
  router.post("/logout", controller.logout);
  router.get("/me", requireAuth, controller.me);
  router.post("/change-password", requireAuth, validate({ body: changePasswordBody }), controller.changePassword);
  return router;
}
