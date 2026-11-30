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

  // ---- people ----

  listUsers = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listUsers());
  };

  createUser = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { email: string; password: string; role: "admin" | "operator" }>(res);
    sendData(res, await this.service.createUser(getAuth(res).userId, body), {}, 201);
  };

  updateUser = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ userId: number }, unknown, { role?: "admin" | "operator"; disabled?: boolean }>(res);
    sendData(res, await this.service.updateUser(getAuth(res).userId, params.userId, body));
  };

  resetPassword = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ userId: number }, unknown, { password: string }>(res);
    await this.service.resetPassword(getAuth(res).userId, params.userId, body.password);
    sendData(res, { reset: true });
  };

  resetTwoFactor = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<{ userId: number }>(res);
    await this.service.resetTwoFactor(getAuth(res).userId, params.userId);
    sendData(res, { reset: true });
  };

  connectAccount = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ userId: number }, unknown, { token: string; label?: string; tokenGeneratedAt?: string }>(res);
    const generatedAt = body.tokenGeneratedAt ? new Date(body.tokenGeneratedAt) : undefined;
    sendData(res, await this.service.connectAccount(getAuth(res).userId, params.userId, { token: body.token, label: body.label, generatedAt }), {}, 201);
  };

  listAccounts = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listAccounts());
  };

  pollerStatus = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.pollerStatus());
  };
}
