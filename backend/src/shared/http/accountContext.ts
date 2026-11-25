import type { Response } from "express";
import { NotFoundError } from "../errors/appError.js";

/**
 * The id of the account a request is about. The ownership check that every /accounts/:accountId route sits behind sets it,
 * so a module that only needs the id (the activity log) can read it without depending on the accounts module.
 */
export function getAccountId(res: Response): number {
  const account = res.locals["account"] as { id: number } | undefined;
  if (!account) throw new NotFoundError("Account not found");
  return account.id;
}
