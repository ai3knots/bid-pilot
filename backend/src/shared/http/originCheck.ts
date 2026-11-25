import type { RequestHandler } from "express";
import { ForbiddenError } from "../errors/appError.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence in depth (the session cookie is also SameSite=Strict): a state-changing request that carries an
 * Origin header must come from the configured front end, or from this API's own host (Swagger UI on :3000).
 * Requests without an Origin header (curl, server-to-server) are allowed: they cannot ride a browser's cookies.
 */
export function originCheck(allowedOrigin: string | undefined): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.header("origin");
    if (!origin) return next();
    const host = req.header("host");
    const fromSpa = allowedOrigin !== undefined && origin === allowedOrigin;
    const fromApiHost = sameHost(origin, host);
    if (fromSpa || fromApiHost) return next();
    next(new ForbiddenError("Cross-origin request rejected"));
  };
}

function sameHost(origin: string, host: string | undefined): boolean {
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}
