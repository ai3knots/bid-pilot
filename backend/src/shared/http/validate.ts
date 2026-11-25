import type { RequestHandler, Response } from "express";
import type { ZodType } from "zod";
import { ValidationError } from "../errors/appError.js";

export interface ValidationSchemas<P, Q, B> {
  params?: ZodType<P>;
  query?: ZodType<Q>;
  body?: ZodType<B>;
}

export interface Validated<P = unknown, Q = unknown, B = unknown> {
  params: P;
  query: Q;
  body: B;
}

/** The schemas each `validate()` middleware enforces, so the API documentation is generated from them and cannot drift. */
const enforced = new WeakMap<RequestHandler, ValidationSchemas<unknown, unknown, unknown>>();

/** The schemas a `validate()` middleware enforces, or undefined for any other handler. */
export function schemasOf(handler: unknown): ValidationSchemas<unknown, unknown, unknown> | undefined {
  return typeof handler === "function" ? enforced.get(handler as RequestHandler) : undefined;
}

/**
 * Parses params, query and body with Zod. Parsed (typed, coerced, stripped) values are stored on
 * `res.locals.valid`: in Express 5 `req.query` is a read-only getter, so it cannot be replaced in place.
 * Details contain the field path and message only, never the submitted value.
 */
export function validate<P = unknown, Q = unknown, B = unknown>(schemas: ValidationSchemas<P, Q, B>): RequestHandler {
  const middleware: RequestHandler = (req, res, next) => {
    const problems: { in: string; path: string; message: string }[] = [];
    const out: Validated = { params: req.params, query: req.query, body: req.body };

    const run = (where: "params" | "query" | "body", schema: ZodType | undefined, value: unknown) => {
      if (!schema) return;
      const r = schema.safeParse(value);
      if (r.success) out[where] = r.data;
      else for (const i of r.error.issues) problems.push({ in: where, path: i.path.join("."), message: i.message });
    };
    run("params", schemas.params, req.params);
    run("query", schemas.query, req.query);
    run("body", schemas.body, req.body);

    if (problems.length) {
      next(new ValidationError(problems));
      return;
    }
    res.locals["valid"] = out;
    next();
  };
  enforced.set(middleware, schemas);
  return middleware;
}

export function getValid<P = unknown, Q = unknown, B = unknown>(res: Response): Validated<P, Q, B> {
  return res.locals["valid"] as Validated<P, Q, B>;
}
