import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { AutobidService } from "./autobid.service.js";
import type { AutobidUpdate, ScheduleInput } from "./autobid.types.js";
import type { IdParam } from "../../shared/http/pagination.js";

export class AutobidController {
  constructor(private readonly service: AutobidService) {}

  get = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.get(getAccount(res).id));
  };

  listSchedules = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listSchedules(getAccount(res).id));
  };

  createSchedule = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, ScheduleInput>(res);
    sendData(res, await this.service.createSchedule(getAuth(res).userId, getAccount(res).id, body), {}, 201);
  };

  updateSchedule = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<IdParam, unknown, ScheduleInput>(res);
    sendData(res, await this.service.updateSchedule(getAuth(res).userId, getAccount(res).id, params.id, body));
  };

  deleteSchedule = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    await this.service.deleteSchedule(getAuth(res).userId, getAccount(res).id, params.id);
    sendData(res, { deleted: true });
  };

  update = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, AutobidUpdate>(res);
    sendData(res, await this.service.update(getAuth(res).userId, getAccount(res), body));
  };
}
