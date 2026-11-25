import type { Request, Response } from "express";
import { getAccountId } from "../../shared/http/accountContext.js";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import type { AuditService } from "./audit.service.js";

export class AuditController {
  constructor(private readonly service: AuditService) {}

  activity = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { month?: string; tz: string; importance?: "important" | "other"; limit: number; cursor?: string }>(res);
    const page = await this.service.activity(getAuth(res).userId, getAccountId(res), query);
    sendData(res, page.items, { month: page.month, nextCursor: page.nextCursor });
  };
}
