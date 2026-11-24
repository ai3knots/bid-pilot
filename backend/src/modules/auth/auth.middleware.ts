import { parseCookie } from "cookie";
import type { RequestHandler } from "express";
import { UnauthenticatedError } from "../../shared/errors/appError.js";
import { bindContext } from "../../shared/domain/context.js";
import { setAuth } from "../../shared/http/authContext.js";
import { SESSION_COOKIE } from "./auth.types.js";
import type { AuthService } from "./auth.service.js";

export function readSessionId(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  return parseCookie(cookieHeader)[SESSION_COOKIE] ?? null;
}

/** Requires a valid session cookie; binds the user to the request and to every log line written for it. */
export function requireAuth(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    const sessionId = readSessionId(req.header("cookie"));
    const session = sessionId ? await auth.authenticate(sessionId) : null;
    if (!sessionId || !session) {
      next(new UnauthenticatedError());
      return;
    }
    setAuth(res, { userId: session.userId, sessionId });
    bindContext({ userId: session.userId });
    next();
  };
}
