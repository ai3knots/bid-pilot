import type { Request, Response } from "express";
import type { HealthService } from "./health.service.js";

/** Probe endpoints return a small plain body (not the API envelope) because orchestrators read the status code. */
export class HealthController {
  constructor(private readonly service: HealthService) {}

  live = (_req: Request, res: Response): void => {
    res.status(200).json(this.service.live());
  };

  ready = async (_req: Request, res: Response): Promise<void> => {
    const report = await this.service.ready();
    res.status(report.ready ? 200 : 503).json({ status: report.ready ? "ready" : "unavailable", checks: report.checks });
  };
}
