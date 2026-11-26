import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { ProfilesService } from "./profiles.service.js";

export class ProfilesController {
  constructor(private readonly service: ProfilesService) {}

  list = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.list(getAccount(res).id));
  };

  sync = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.sync(getAuth(res).userId, getAccount(res).id));
  };

  setDescription = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ profileId: number }, unknown, { description: string | null }>(res);
    sendData(res, await this.service.setDescription(getAuth(res).userId, getAccount(res).id, params.profileId, body.description));
  };

  aiMatch = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.aiMatchStatus(getAccount(res).id));
  };

  setAiMatch = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { enabled: boolean }>(res);
    sendData(res, await this.service.setAiMatch(getAuth(res).userId, getAccount(res).id, body.enabled));
  };
}
