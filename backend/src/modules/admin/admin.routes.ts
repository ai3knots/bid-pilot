import { Router, type RequestHandler } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AdminController } from "./admin.controller.js";
import { activateBody, clearQuery, connectAccountBody, createUserBody, resetPasswordBody, updateUserBody, userIdParam } from "./admin.dto.js";

/** Mounted at /admin, behind the session check; `admin` additionally requires the admin role. */
export function adminRoutes(controller: AdminController, admin: RequestHandler): Router {
  const router = Router();
  router.use(admin);
  router.get("/kill-switch", controller.killSwitch);
  router.put("/kill-switch", validate({ body: activateBody }), controller.activate);
  router.delete("/kill-switch", validate({ query: clearQuery }), controller.clear);

  router.get("/users", controller.listUsers);
  router.post("/users", validate({ body: createUserBody }), controller.createUser);
  router.patch("/users/:userId", validate({ params: userIdParam, body: updateUserBody }), controller.updateUser);
  router.post("/users/:userId/reset-password", validate({ params: userIdParam, body: resetPasswordBody }), controller.resetPassword);
  router.post("/users/:userId/reset-2fa", validate({ params: userIdParam }), controller.resetTwoFactor);
  router.post("/users/:userId/accounts", validate({ params: userIdParam, body: connectAccountBody }), controller.connectAccount);
  router.get("/accounts", controller.listAccounts);
  router.get("/poller", controller.pollerStatus);
  return router;
}
