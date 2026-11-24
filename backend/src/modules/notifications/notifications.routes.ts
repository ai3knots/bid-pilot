import { Router } from "express";
import { z } from "zod";
import { validate } from "../../shared/http/validate.js";
import type { NotificationsController } from "./notifications.controller.js";

const streamQuery = z.object({ accountId: z.coerce.number().int().positive().optional() });

/** Mounted at /events, behind the session check. `?accountId=` limits the stream to one of the user's accounts. */
export function notificationsRoutes(controller: NotificationsController): Router {
  const router = Router();
  router.get("/", validate({ query: streamQuery }), controller.stream);
  return router;
}
