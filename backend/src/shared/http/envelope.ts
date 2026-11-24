import type { Response } from "express";
import type { ErrorCode } from "../errors/appError.js";

export interface ResponseMeta {
  requestId?: string;
  nextCursor?: string | null;
  [key: string]: unknown;
}

export interface SuccessBody<T> {
  data: T;
  meta: ResponseMeta;
}

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/** Sends `{ data, meta }`. The request id is added by the caller's middleware via res.locals. */
export function sendData<T>(res: Response, data: T, meta: ResponseMeta = {}, status = 200): void {
  const rid: unknown = res.locals["requestId"];
  const requestId = typeof rid === "string" ? rid : undefined;
  const body: SuccessBody<T> = { data, meta: requestId ? { requestId, ...meta } : meta };
  res.status(status).json(body);
}
