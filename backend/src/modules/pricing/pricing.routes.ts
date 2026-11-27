import { Router } from "express";
import { validate } from "../../shared/http/validate.js";
import type { PricingController } from "./pricing.controller.js";
import { currencyPriceRulesBody, periodRulesBody, priceRulesBody, pricingSettingsBody, scopedRulesBody } from "./pricing.dto.js";

/** Mounted at /accounts/:accountId/pricing. */
export function pricingRoutes(controller: PricingController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.getSettings);
  router.put("/", validate({ body: pricingSettingsBody }), controller.updateSettings);
  router.get("/price-rules", controller.listPriceRules);
  router.put("/price-rules", validate({ body: priceRulesBody }), controller.replacePriceRules);
  router.get("/currency-price-rules", controller.listCurrencyPriceRules);
  router.put("/currency-price-rules", validate({ body: currencyPriceRulesBody }), controller.replaceCurrencyPriceRules);
  router.get("/scoped-rules", controller.listScopedRules);
  router.put("/scoped-rules", validate({ body: scopedRulesBody }), controller.replaceScopedRules);
  router.get("/categories", controller.listCategories);
  router.post("/categories/refresh", controller.refreshCategories);
  router.get("/budget-tiers", controller.budgetTiers);
  router.get("/period-rules", controller.listPeriodRules);
  router.put("/period-rules", validate({ body: periodRulesBody }), controller.replacePeriodRules);
  return router;
}
