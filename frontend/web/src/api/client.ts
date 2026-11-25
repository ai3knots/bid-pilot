const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "http://localhost:3000/api/v1";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(message: string, code: string, status: number, details?: unknown, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }
}

export interface ApiMeta {
  [key: string]: unknown;
}

type JsonBody = object | unknown[] | null | undefined;

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function api<T>(
  path: string,
  init: RequestInit & { json?: JsonBody } = {},
): Promise<{ data: T; meta: ApiMeta }> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${API_BASE}${path.startsWith("/") ? path : `/${path}`}`, {
    ...init,
    headers,
    credentials: "include",
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
  const body = await parseBody(res);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string; details?: unknown; requestId?: string } } | null)?.error;
    throw new ApiError(err?.message ?? (res.statusText || "Request failed"), err?.code ?? "HTTP_ERROR", res.status, err?.details, err?.requestId);
  }
  const envelope = body as { data?: T; meta?: ApiMeta } | null;
  return { data: (envelope?.data as T) ?? (body as T), meta: envelope?.meta ?? {} };
}

export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const res = await fetch(`${API_BASE}${path.startsWith("/") ? path : `/${path}`}`, {
    ...init,
    credentials: "include",
  });
  if (!res.ok) {
    const body = await parseBody(res);
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(err?.message ?? (res.statusText || "Request failed"), err?.code ?? "HTTP_ERROR", res.status);
  }
  return res.blob();
}

export function newIdempotencyKey(): string {
  return `web_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

export { API_BASE };
