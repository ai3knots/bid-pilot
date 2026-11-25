import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { pageMeta, type IdParam } from "../../shared/http/pagination.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { TemplateInput, TemplatesService } from "./templates.service.js";
import type { TemplateSort } from "./templates.types.js";

interface TemplateListQuery {
  page: number;
  pageSize: number;
  q?: string;
  order: "asc" | "desc";
  sort: TemplateSort;
  categoryId?: number;
  skillId?: number;
}

export class TemplatesController {
  constructor(private readonly service: TemplatesService) {}

  // categories
  listCategories = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listCategories(getAccount(res).id));
  };
  createCategory = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { name: string; includeInEveryBid: boolean }>(res);
    sendData(res, await this.service.createCategory(getAccount(res).id, body), {}, 201);
  };
  createDefaultCategories = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.createDefaultCategories(getAccount(res).id), {}, 201);
  };
  updateCategory = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<IdParam, unknown, { name?: string; includeInEveryBid?: boolean }>(res);
    sendData(res, await this.service.updateCategory(getAccount(res).id, params.id, body));
  };
  moveCategory = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<IdParam, unknown, { direction: "up" | "down" }>(res);
    sendData(res, await this.service.moveCategory(getAccount(res).id, params.id, body.direction));
  };
  deleteCategory = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    await this.service.deleteCategory(getAccount(res).id, params.id);
    sendData(res, { deleted: true });
  };

  // templates
  listTemplates = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValid<unknown, TemplateListQuery>(res);
    const { rows, total } = await this.service.listTemplates(getAccount(res).id, query);
    sendData(res, rows, pageMeta(total, query.page, query.pageSize));
  };
  previewTemplate = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { skillId: number }>(res);
    sendData(res, await this.service.preview(getAccount(res).id, body.skillId));
  };
  getTemplate = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    sendData(res, await this.service.getTemplate(getAccount(res).id, params.id));
  };
  createTemplate = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, TemplateInput>(res);
    sendData(res, await this.service.createTemplate(getAccount(res).id, body), {}, 201);
  };
  updateTemplate = async (_req: Request, res: Response): Promise<void> => {
    const { params, body } = getValid<IdParam, unknown, TemplateInput>(res);
    sendData(res, await this.service.updateTemplate(getAccount(res).id, params.id, body));
  };
  deleteTemplate = async (_req: Request, res: Response): Promise<void> => {
    const { params } = getValid<IdParam>(res);
    await this.service.deleteTemplate(getAccount(res).id, params.id);
    sendData(res, { deleted: true });
  };
}
