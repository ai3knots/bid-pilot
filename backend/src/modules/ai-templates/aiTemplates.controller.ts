import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { pageMeta, type IdParam } from "../../shared/http/pagination.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { WizardAnswers } from "../proposals/index.js";
import type { AiTemplatesService } from "./aiTemplates.service.js";
import type { AiTemplateInput, AiTemplateSort } from "./aiTemplates.types.js";

interface ListQuery {
  page: number;
  pageSize: number;
  q?: string;
  order: "asc" | "desc";
  sort: AiTemplateSort;
  skillId?: number;
}

export class AiTemplatesController {
  constructor(private readonly service: AiTemplatesService) {}

  list = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, ListQuery>(res);
    const { rows, total } = await this.service.list(getAccount(res).id, query);
    sendData(res, rows, pageMeta(total, query.page, query.pageSize));
  };
  get = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    sendData(res, await this.service.get(getAccount(res).id, params.id));
  };
  create = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, AiTemplateInput>(res);
    sendData(res, await this.service.create(getAccount(res).id, body), {}, 201);
  };
  update = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<IdParam, unknown, AiTemplateInput>(res);
    sendData(res, await this.service.update(getAccount(res).id, params.id, body));
  };
  wizard = (_req: Request, res: Response): void => {
    const { body } = getValid<unknown, unknown, WizardAnswers>(res);
    sendData(res, this.service.wizard(body));
  };
  remove = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    await this.service.remove(getAccount(res).id, params.id);
    sendData(res, { deleted: true });
  };
}
