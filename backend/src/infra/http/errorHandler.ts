import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import type { Logger } from "../logging/logger.js";
import { AppError, NotFoundError, type ErrorCode } from "../../shared/errors/appError.js";
import type { ErrorBody } from "../../shared/http/envelope.js";

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new NotFoundError("Route not found"));
};

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
}

/** body-parser and similar middleware attach a status; map the client-caused ones to a safe envelope. */
function fromHttpLike(err: unknown): { code: ErrorCode; message: string; status: number } | null {
  const e = err as HttpLikeError;
  const status = e.status ?? e.statusCode;
  if (typeof status !== "number") return null;
  if (status === 413) return { code: "PAYLOAD_TOO_LARGE", message: "Request body too large", status };
  if (status >= 400 && status < 500) return { code: "VALIDATION_FAILED", message: "Malformed request", status };
  return null;
}

/**
 * The single place that turns errors into responses. Operational AppErrors reach the client as-is (their
 * details are written to be client-safe). Everything else becomes a generic INTERNAL response: the message,
 * stack and any upstream text stay in the log only.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err, _req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const rid: unknown = res.locals["requestId"];
    const requestId = typeof rid === "string" ? rid : undefined;
    const send = (status: number, error: ErrorBody["error"]) => {
      const body: ErrorBody = { error: requestId ? { ...error, requestId } : error };
      res.status(status).json(body);
    };

    if (err instanceof AppError && err.isOperational) {
      if (err.httpStatus >= 500) logger.error({ err, code: err.code }, "operational error");
      else logger.info({ code: err.code, status: err.httpStatus }, err.message);
      if ("retryAfterSeconds" in err && typeof err.retryAfterSeconds === "number") res.setHeader("Retry-After", String(err.retryAfterSeconds));
      send(err.httpStatus, { code: err.code, message: err.message, ...(err.details === undefined ? {} : { details: err.details }) });
      return;
    }

    if (err instanceof ZodError) {
      send(400, {
        code: "VALIDATION_FAILED",
        message: "Request validation failed",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
      return;
    }

    const http = fromHttpLike(err);
    if (http) {
      logger.info({ status: http.status }, http.message);
      send(http.status, { code: http.code, message: http.message });
      return;
    }

    logger.error({ err }, "unhandled error");
    send(500, { code: "INTERNAL", message: "Internal server error" });
  };
}
