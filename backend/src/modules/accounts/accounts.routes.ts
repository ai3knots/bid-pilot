import { Router, type RequestHandler } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AccountsController } from "./accounts.controller.js";
import { connectBody, replaceTokenBody, updateAccountBody } from "./accounts.dto.js";

/**
 * Mounted at /accounts, behind the auth middleware. `scope` validates :accountId and checks ownership. Adding an account is for
 * administrators (`admin`); the owner of an account can still rename it, change its settings and replace its token.
 */
export function accountsRoutes(controller: AccountsController, scope: RequestHandler, admin: RequestHandler): Router {
  const router = Router();
  router.get("/", controller.list);
  router.post("/", admin, validate({ body: connectBody }), controller.connect);
  router.get("/:accountId", scope, controller.get);
  router.patch("/:accountId", scope, validate({ body: updateAccountBody }), controller.update);
  router.put("/:accountId/token", scope, validate({ body: replaceTokenBody }), controller.replaceToken);
  return router;
}
