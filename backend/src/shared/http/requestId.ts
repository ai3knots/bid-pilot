import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { runWithContext } from "../domain/context.js";

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Accepts a caller's X-Request-Id only if it is short and plain (it ends up in logs and headers), otherwise
 * generates one. The id is bound to the async context so every log line inside the request carries it.
 */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header("x-request-id");
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals["requestId"] = id;
  res.setHeader("X-Request-Id", id);
  runWithContext({ requestId: id }, next);
};
