import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import { getAccount } from "../accounts/index.js";
import type { PricingService, ScopedRuleInput } from "./pricing.service.js";
import { BUDGET_TIERS, type CurrencyPriceRuleView, type PeriodRuleView, type PriceRuleView, type PricingSettingsView } from "./pricing.types.js";

export class PricingController {
  constructor(private readonly service: PricingService) {}

  getSettings = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.getSettings(getAccount(res).id));
  };
  updateSettings = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, PricingSettingsView>(res);
    sendData(res, await this.service.updateSettings(getAuth(res).userId, getAccount(res).id, body));
  };

  listPriceRules = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listPriceRules(getAccount(res).id));
  };
  replacePriceRules = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { rules: PriceRuleView[] }>(res);
    sendData(res, await this.service.replacePriceRules(getAuth(res).userId, getAccount(res).id, body.rules));
  };

  listCurrencyPriceRules = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listCurrencyPriceRules(getAccount(res).id));
  };
  replaceCurrencyPriceRules = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { rules: CurrencyPriceRuleView[] }>(res);
    sendData(res, await this.service.replaceCurrencyPriceRules(getAuth(res).userId, getAccount(res).id, body.rules));
  };

  listScopedRules = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listScopedRules(getAccount(res).id));
  };
  replaceScopedRules = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { rules: ScopedRuleInput[] }>(res);
    sendData(res, await this.service.replaceScopedRules(getAuth(res).userId, getAccount(res).id, body.rules));
  };
  listCategories = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listCategories());
  };
  refreshCategories = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.refreshCategories(getAuth(res).userId, getAccount(res).id));
  };

  budgetTiers = (_req: Request, res: Response): void => {
    sendData(res, BUDGET_TIERS);
  };

  listPeriodRules = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, await this.service.listPeriodRules(getAccount(res).id));
  };
  replacePeriodRules = async (_req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { rules: PeriodRuleView[] }>(res);
    sendData(res, await this.service.replacePeriodRules(getAuth(res).userId, getAccount(res).id, body.rules));
  };
}
