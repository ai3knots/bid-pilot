import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import type { AdminService } from "./admin.service.js";

export class AdminController {
  constructor(private readonly service: AdminService) {}

  killSwitch = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.overview());
  };

  activate = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { accountId?: number; reason: string }>(res);
    sendData(res, await this.service.activate(getAuth(res).userId, { accountId: body.accountId }, body.reason));
  };

  clear = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { accountId?: number }>(res);
    sendData(res, await this.service.clear(getAuth(res).userId, { accountId: query.accountId }));
  };
}
