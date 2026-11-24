import type { RequestHandler, Response } from "express";
import { bindContext } from "../../shared/domain/context.js";
import { ValidationError } from "../../shared/errors/appError.js";
import { getAuth } from "../../shared/http/authContext.js";
import type { AccountsService } from "./accounts.service.js";
import type { AccountRecord } from "./accounts.types.js";
import { accountIdParam } from "./accounts.dto.js";

/**
 * For routes under /accounts/:accountId/...: validates the id, checks the account belongs to the logged-in user
 * (404 otherwise) and exposes it to later handlers. Every account-scoped module mounts behind this.
 */
export function accountScope(accounts: AccountsService): RequestHandler {
  return async (req, res, next) => {
    const parsed = accountIdParam.safeParse(req.params);
    if (!parsed.success) {
      next(new ValidationError([{ in: "params", path: "accountId", message: "must be a positive integer" }]));
      return;
    }
    const account = await accounts.requireOwned(getAuth(res).userId, parsed.data.accountId);
    res.locals["account"] = account;
    bindContext({ accountId: account.id });
    next();
  };
}

export function getAccount(res: Response): AccountRecord {
  return res.locals["account"] as AccountRecord;
}
