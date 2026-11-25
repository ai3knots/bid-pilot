import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { getAccount } from "../accounts/index.js";
import type { SetupChecksService } from "./setup-checks.service.js";

export class SetupChecksController {
  constructor(private readonly service: SetupChecksService) {}

  check = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.check(getAccount(res).id));
  };
}
