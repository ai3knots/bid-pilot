import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { FiltersService } from "./filters.service.js";
import type { FilterKind, FilterSettings } from "./filters.types.js";

export class FiltersController {
  constructor(private readonly service: FiltersService) {}

  get = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<{ kind: FilterKind }>(res);
    sendData(res, await this.service.get(getAccount(res).id, params.kind));
  };

  patch = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ kind: FilterKind }, unknown, Partial<FilterSettings>>(res);
    sendData(res, await this.service.patch(getAuth(res).userId, getAccount(res).id, params.kind, body));
  };

  replace = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ kind: FilterKind }, unknown, FilterSettings>(res);
    sendData(res, await this.service.replace(getAuth(res).userId, getAccount(res).id, params.kind, body));
  };
}
