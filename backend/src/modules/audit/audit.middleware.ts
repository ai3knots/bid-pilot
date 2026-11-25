import type { Request, RequestHandler, Response } from "express";
import { getAccountId } from "../../shared/http/accountContext.js";
import { getAuth } from "../../shared/http/authContext.js";
import type { AuditService } from "./audit.service.js";

export interface ChangeRecorderOptions {
  /** Requests that look like changes but are not (a preview, a wizard). */
  ignore?: (req: Request) => boolean;
}

/** "POST /:id/move" is "moved", "PUT /priority" is "priority_changed": what a successful change to this resource is called. */
export function changeVerb(method: string, path: string): string | null {
  const m = method.toUpperCase();
  const p = path.replace(/\/+$/, "") || "/";
  if (p.endsWith("/priority")) return m === "DELETE" ? "priority_reset" : m === "PUT" ? "priority_changed" : null;
  if (p.endsWith("/move")) return m === "POST" ? "moved" : null;
  if (p.endsWith("/defaults")) return m === "POST" ? "defaults_created" : null;
  if (m === "POST") return "created";
  if (m === "PUT" || m === "PATCH") return "updated";
  if (m === "DELETE") return "deleted";
  return null;
}

/** The id in a path like "/5" or "/5/move", or undefined when the path names no one thing. */
export function idInPath(path: string): number | undefined {
  const m = /^\/(\d+)(?:\/|$)/.exec(path);
  return m ? Number(m[1]) : undefined;
}

/**
 * Writes an audit entry ("template.created", "skill.deleted", ...) after a request that changed a resource succeeded, for the
 * Activity page. It runs behind the account check, so the person and the account are known, and it records only the
 * resource's id: never the body. A failed request records nothing. Mounted per resource, so one place covers every route.
 *
 * The method and path are read when the request arrives: by the time the response is done, Express may have put the full
 * address back, and the route's own parameters are not known yet.
 */
export function recordChanges(audit: AuditService, resource: string, options: ChangeRecorderOptions = {}): RequestHandler {
  return (req: Request, res: Response, next) => {
    const verb = changeVerb(req.method, req.path);
    const id = idInPath(req.path);
    const skipped = verb === null || options.ignore?.(req) === true;
    if (!skipped) {
      res.on("finish", () => {
        if (res.statusCode >= 400) return;
        void audit.record({ actorUserId: getAuth(res).userId, accountId: getAccountId(res), action: `${resource}.${verb}`, details: id === undefined ? {} : { id } });
      });
    }
    next();
  };
}
