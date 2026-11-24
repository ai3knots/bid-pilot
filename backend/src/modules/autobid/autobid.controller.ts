import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { AutobidService } from "./autobid.service.js";
import type { AutobidUpdate } from "./autobid.types.js";

export class AutobidController {
  constructor(private readonly service: AutobidService) {}

  get = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.get(getAccount(res).id));
  };

  update = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, AutobidUpdate>(res);
    sendData(res, await this.service.update(getAuth(res).userId, getAccount(res), body));
  };
}
