import { Router, type RequestHandler } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AuthController } from "./auth.controller.js";
import { changePasswordBody, disableTwoFactorBody, enableTwoFactorBody, loginBody, verifyTwoFactorBody } from "./auth.dto.js";

/** `requireAuth` is passed in so this file stays free of wiring. Login, logout and the code step of a sign-in are the public routes. */
export function authRoutes(controller: AuthController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.post("/login", validate({ body: loginBody }), controller.login);
  router.post("/2fa/verify", validate({ body: verifyTwoFactorBody }), controller.verifyTwoFactor);
  router.post("/logout", controller.logout);
  router.get("/me", requireAuth, controller.me);
  router.post("/2fa/setup", requireAuth, controller.setupTwoFactor);
  router.post("/2fa/enable", requireAuth, validate({ body: enableTwoFactorBody }), controller.enableTwoFactor);
  router.post("/2fa/disable", requireAuth, validate({ body: disableTwoFactorBody }), controller.disableTwoFactor);
  router.post("/change-password", requireAuth, validate({ body: changePasswordBody }), controller.changePassword);
  return router;
}
