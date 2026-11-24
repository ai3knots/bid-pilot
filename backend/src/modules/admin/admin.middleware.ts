import type { RequestHandler } from "express";
import { ForbiddenError } from "../../shared/errors/appError.js";
import { getAuth } from "../../shared/http/authContext.js";
import type { UsersService } from "../users/index.js";

/** Only users with the admin role pass. The role is read from the database on every request, never trusted from the session. */
export function requireAdmin(users: UsersService): RequestHandler {
  return async (_req, res, next) => {
    const user = await users.findById(getAuth(res).userId);
    if (!user || user.role !== "admin" || user.disabledAt !== null) {
      next(new ForbiddenError("This action needs an administrator"));
      return;
    }
    next();
  };
}
