import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { AutobidController } from "./autobid.controller.js";
import { idParam } from "../../shared/http/pagination.js";
import { autobidBody, scheduleBody } from "./autobid.dto.js";

/** Mounted at /accounts/:accountId/autobid. */
export function autobidRoutes(controller: AutobidController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.get);
  router.put("/", validate({ body: autobidBody }), controller.update);
  router.get("/schedules", controller.listSchedules);
  router.post("/schedules", validate({ body: scheduleBody }), controller.createSchedule);
  router.put("/schedules/:id", validate({ params: idParam, body: scheduleBody }), controller.updateSchedule);
  router.delete("/schedules/:id", validate({ params: idParam }), controller.deleteSchedule);
  return router;
}
