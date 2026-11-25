import type { Router } from "express";
import { z, type ZodType } from "zod";
import { schemasOf } from "../shared/http/validate.js";

type Json = Record<string, unknown>;

/** A router and where it is mounted. `access` says who may call its routes. */
export interface DocMount {
  /** Express-style prefix, e.g. "/accounts/:accountId/skills". */
  path: string;
  tag: string;
  router: Router;
  access: "session" | "admin";
}

/** Hand-written prose for one operation. Everything structural (paths, methods, inputs) is read from the routers. */
export interface OperationDoc {
  summary: string;
  description?: string;
  /** Success status when it is not 200. */
  status?: number;
  /** What `data` holds on success. The services return plain objects, so this is prose, not a schema. */
  returns?: string;
  /** Extra failures worth naming, by status. The common ones (400, 401, 403, 404) are added automatically. */
  errors?: Record<number, string>;
  /** Headers that are read outside `validate()`. */
  headers?: { name: string; description: string; pattern?: string }[];
  /** No session needed. */
  public?: boolean;
  /** A server-sent event stream, not JSON. */
  stream?: string;
  /** A file download, not JSON. */
  file?: { mediaType: string; description: string };
}

export interface OpenApiInfo {
  title: string;
  version: string;
  description: string;
  sessionCookie: string;
}

export interface BuiltOpenApi {
  document: Json;
  /** Every "METHOD /path/{param}" found on the routers. */
  operations: string[];
  /** Found on a router but missing from the catalog. */
  undocumented: string[];
  /** In the catalog but not on any router. */
  stale: string[];
}

interface RouteLayer {
  route?: { path: unknown; methods: Record<string, boolean>; stack: { handle: unknown }[] };
}

const METHOD_ORDER = ["get", "post", "put", "patch", "delete"] as const;

/** Express keeps registered routes on `router.stack`; this is the only place that reads it. */
function routesOf(router: Router): { method: string; path: string; handlers: unknown[] }[] {
  const stack = (router as unknown as { stack: RouteLayer[] }).stack;
  const found: { method: string; path: string; handlers: unknown[] }[] = [];
  for (const layer of stack) {
    const route = layer.route;
    if (!route) continue;
    if (typeof route.path !== "string") throw new Error(`Cannot document a route whose path is not a string: ${String(route.path)}`);
    for (const method of METHOD_ORDER) {
      if (route.methods[method]) found.push({ method, path: route.path, handlers: route.stack.map((l) => l.handle) });
    }
  }
  return found;
}

/** Express `:id` to OpenAPI `{id}`, and a router's own "/" adds nothing to its mount path. */
export function toOpenApiPath(mount: string, route: string): string {
  const joined = (mount + (route === "/" ? "" : route)).replace(/:([A-Za-z0-9_]+)/g, "{$1}");
  return joined === "" ? "/" : joined;
}

/** JSON Schema for what a client may send. Coercions (query strings to numbers) show as the number they become. */
function inputSchema(schema: ZodType): Json {
  const { $schema: _dropped, ...rest } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Json;
  return stripNoise(rest) as Json;
}

/** Zod bounds every integer by +/- Number.MAX_SAFE_INTEGER; those bounds only clutter the page. */
function stripNoise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNoise);
  if (value === null || typeof value !== "object") return value;
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) {
    if ((k === "maximum" && v === Number.MAX_SAFE_INTEGER) || (k === "minimum" && v === -Number.MAX_SAFE_INTEGER)) continue;
    out[k] = stripNoise(v);
  }
  return out;
}

function parametersFrom(where: "path" | "query", schema: ZodType | undefined, names?: string[]): Json[] {
  const obj = schema ? inputSchema(schema) : undefined;
  const props = (obj?.["properties"] ?? {}) as Record<string, Json>;
  const required = new Set((obj?.["required"] ?? []) as string[]);
  const keys = where === "path" ? (names ?? []) : Object.keys(props);
  return keys.map((name) => {
    // A path parameter checked outside validate() (the account id, by the ownership check) is a positive integer.
    const fallback: Json = { type: "integer", exclusiveMinimum: 0 };
    return { name, in: where, required: where === "path" ? true : required.has(name), schema: props[name] ?? fallback };
  });
}

function errorResponse(description: string): Json {
  return { description, content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } };
}

const STANDARD_ERRORS: Record<number, string> = {
  400: "The request failed validation. `error.details` lists each field and what is wrong with it.",
  401: "No valid session. Log in first.",
  403: "Not allowed (administrators only, or a cross-origin request).",
  404: "Not found, or not yours. Another user's account answers 404 so its existence is not revealed.",
};

export function buildOpenApi(mounts: DocMount[], catalog: Record<string, OperationDoc>, info: OpenApiInfo): BuiltOpenApi {
  const paths: Record<string, Json> = {};
  const operations: string[] = [];
  const undocumented: string[] = [];

  for (const mount of mounts) {
    for (const route of routesOf(mount.router)) {
      const path = toOpenApiPath(mount.path, route.path);
      const key = `${route.method.toUpperCase()} ${path}`;
      operations.push(key);
      const doc = catalog[key];
      if (!doc) undocumented.push(key);

      const enforced = route.handlers.map(schemasOf).filter((s) => s !== undefined);
      const params = enforced.find((s) => s.params)?.params;
      const query = enforced.find((s) => s.query)?.query;
      const body = enforced.find((s) => s.body)?.body;
      const pathNames = [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1] as string);
      const secured = !doc?.public;

      const parameters: Json[] = [
        ...parametersFrom("path", params, pathNames),
        ...parametersFrom("query", query),
        ...(doc?.headers ?? []).map((h) => ({
          name: h.name,
          in: "header",
          required: false,
          description: h.description,
          schema: { type: "string", ...(h.pattern ? { pattern: h.pattern } : {}) },
        })),
      ];

      const successStatus = doc?.status ?? 200;
      const success: Json = doc?.file
        ? { description: doc.file.description, content: { [doc.file.mediaType]: { schema: { type: "string", format: "binary" } } } }
        : doc?.stream
          ? { description: doc.stream, content: { "text/event-stream": { schema: { type: "string" } } } }
          : {
            description: doc?.returns ?? "Success.",
            content: { "application/json": { schema: { $ref: "#/components/schemas/SuccessEnvelope" } } },
          };

      const responses: Record<string, Json> = { [String(successStatus)]: success };
      const auto: number[] = [];
      if (body || query || params) auto.push(400);
      if (secured) auto.push(401);
      if (mount.access === "admin") auto.push(403);
      if (pathNames.length > 0) auto.push(404);
      for (const status of auto) responses[String(status)] = errorResponse(STANDARD_ERRORS[status] as string);
      for (const [status, text] of Object.entries(doc?.errors ?? {})) responses[status] = errorResponse(text);

      const adminNote = mount.access === "admin" ? "Administrators only." : undefined;
      const description = [doc?.description, adminNote].filter(Boolean).join("\n\n");

      const operation: Json = {
        tags: [mount.tag],
        summary: doc?.summary ?? "(undocumented)",
        ...(description ? { description } : {}),
        operationId: key.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
        ...(parameters.length ? { parameters } : {}),
        ...(body ? { requestBody: { required: !("default" in inputSchema(body)), content: { "application/json": { schema: inputSchema(body) } } } } : {}),
        responses,
        security: secured ? [{ sessionCookie: [] }] : [],
      };
      (paths[path] ??= {})[route.method] = operation;
    }
  }

  const stale = Object.keys(catalog).filter((k) => !operations.includes(k));

  const document: Json = {
    openapi: "3.1.0",
    info: { title: info.title, version: info.version, description: info.description },
    tags: [...new Set(mounts.map((m) => m.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: info.sessionCookie,
          description: "Log in with POST /auth/login on this page. The browser then keeps the session cookie and sends it with every request.",
        },
      },
      schemas: {
        SuccessEnvelope: {
          type: "object",
          required: ["data", "meta"],
          properties: {
            data: { description: "The result. Its shape is described in each operation's response text." },
            meta: {
              type: "object",
              properties: {
                requestId: { type: "string", description: "Also sent as the X-Request-Id header. Quote it when reporting a problem." },
                nextCursor: { type: ["string", "null"], description: "Pass as `cursor` to get the next page. Null or missing on the last page." },
              },
              additionalProperties: true,
            },
          },
        },
        ErrorResponse: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: {
                  type: "string",
                  description: "A stable machine-readable code.",
                  enum: [
                    "VALIDATION_FAILED",
                    "NOT_FOUND",
                    "CONFLICT",
                    "UNAUTHENTICATED",
                    "FORBIDDEN",
                    "RATE_LIMITED",
                    "UPSTREAM_ERROR",
                    "PRECONDITION_FAILED",
                    "PAYLOAD_TOO_LARGE",
                    "SERVICE_UNAVAILABLE",
                    "INTERNAL",
                  ],
                },
                message: { type: "string" },
                details: { description: "Safe to show. For VALIDATION_FAILED, a list of { in, path, message }; for some precondition failures, a `code` that names the exact reason." },
                requestId: { type: "string" },
              },
            },
          },
        },
      },
    },
  };

  return { document, operations, undocumented, stale };
}
