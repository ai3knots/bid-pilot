import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { SkillsService } from "./skills.service.js";

export class SkillsController {
  constructor(private readonly service: SkillsService) {}

  list = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.list(getAccount(res).id));
  };

  sync = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.sync(getAuth(res).userId, getAccount(res).id));
  };

  add = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { skillId: number; name: string; state: "included" | "excluded" }>(res);
    sendData(res, await this.service.add(getAccount(res).id, body), {}, 201);
  };

  update = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<{ skillId: number }, unknown, { enabled?: boolean; state?: "included" | "excluded" }>(res);
    sendData(res, await this.service.update(getAccount(res).id, params.skillId, body));
  };

  catalog = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, { q: string }>(res);
    sendData(res, await this.service.searchCatalog(getAuth(res).userId, getAccount(res).id, query.q));
  };

  bulkUpdate = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { skillIds: number[] | "all"; enabled?: boolean; state?: "included" | "excluded" }>(res);
    sendData(res, await this.service.bulkUpdate(getAuth(res).userId, getAccount(res).id, body));
  };

  remove = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<{ skillId: number }>(res);
    await this.service.remove(getAccount(res).id, params.skillId);
    sendData(res, { deleted: true });
  };

  setPriority = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { skillIds: number[] }>(res);
    sendData(res, await this.service.setPriority(getAccount(res).id, body.skillIds));
  };

  resetPriority = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.resetPriority(getAccount(res).id));
  };
}
