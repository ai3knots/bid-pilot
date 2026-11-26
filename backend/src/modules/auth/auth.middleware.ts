import { parseCookie } from "cookie";
import type { RequestHandler } from "express";
import { PreconditionFailedError, UnauthenticatedError } from "../../shared/errors/appError.js";
import { bindContext } from "../../shared/domain/context.js";
import { setAuth } from "../../shared/http/authContext.js";
import { SESSION_COOKIE } from "./auth.types.js";
import type { AuthService } from "./auth.service.js";

export function readSessionId(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  return parseCookie(cookieHeader)[SESSION_COOKIE] ?? null;
}

/** What a person whose password an administrator chose may still do: see who they are, and replace the password. Logout needs no session. */
const ALLOWED_WHILE_PASSWORD_PENDING = /\/auth\/(me|change-password)$/;

/**
 * Requires a valid session cookie; binds the user to the request and to every log line written for it. A person who has to
 * replace an administrator-chosen password gets a 412 `PASSWORD_CHANGE_REQUIRED` from everything except the two calls above.
 */
export function requireAuth(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    const sessionId = readSessionId(req.header("cookie"));
    const session = sessionId ? await auth.authenticate(sessionId) : null;
    if (!sessionId || !session) {
      next(new UnauthenticatedError());
      return;
    }
    if (session.mustChangePassword && !ALLOWED_WHILE_PASSWORD_PENDING.test((req.originalUrl.split("?")[0] ?? "").replace(/\/+$/, ""))) {
      next(new PreconditionFailedError("Set a new password before continuing.", { code: "PASSWORD_CHANGE_REQUIRED" }));
      return;
    }
    setAuth(res, { userId: session.userId, sessionId });
    bindContext({ userId: session.userId });
    next();
  };
}
