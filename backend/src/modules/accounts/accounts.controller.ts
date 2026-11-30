import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import type { AccountPatch } from "./accounts.repository.js";
import type { AccountsService } from "./accounts.service.js";
import { getAccount } from "./accounts.middleware.js";

export class AccountsController {
  constructor(private readonly service: AccountsService) {}

  list = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.list(getAuth(res).userId));
  };

  connect = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { token: string; label?: string; tokenGeneratedAt?: string }>(res);
    const generatedAt = body.tokenGeneratedAt ? new Date(body.tokenGeneratedAt) : undefined;
    sendData(res, await this.service.connect(getAuth(res).userId, { token: body.token, label: body.label, generatedAt }), {}, 201);
  };

  get = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.getView(getAuth(res).userId, getAccount(res).id));
  };

  update = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, AccountPatch>(res);
    sendData(res, await this.service.update(getAuth(res).userId, getAccount(res).id, body));
  };

  replaceToken = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { token: string; tokenGeneratedAt?: string }>(res);
    sendData(res, await this.service.replaceToken(getAuth(res).userId, getAccount(res).id, body.token, body.tokenGeneratedAt ? new Date(body.tokenGeneratedAt) : undefined));
  };
}
