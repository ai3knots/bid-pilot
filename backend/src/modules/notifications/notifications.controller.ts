import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { getValid } from "../../shared/http/validate.js";
import type { SseHub } from "./notifications.hub.js";

export class NotificationsController {
  constructor(private readonly hub: SseHub) {}

  /** GET /events: the open stream. Errors before the stream starts are ordinary JSON errors; after it starts there is no envelope. */
  stream = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { accountId?: number }>(res);
    await this.hub.connect(getAuth(res).userId, res, { accountId: query.accountId });
  };
}
