// Tiny Freelancer API client for the spikes. The token is only ever sent as a request header.
const TOKEN = process.env.FLN_TOKEN;
export const BASE = (process.env.FLN_BASE || "https://www.freelancer.com").replace(/\/+$/, "");

if (!TOKEN) {
  console.error("FLN_TOKEN is not set. Run with: node --env-file=backend/.env <script>");
  process.exit(1);
}

export async function api(method, path, { params = {}, json } = {}) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(`${k}[]`, String(x)));
    else u.searchParams.append(k, v === true ? "true" : String(v));
  }
  const headers = { "freelancer-oauth-v1": TOKEN };
  if (json !== undefined) headers["content-type"] = "application/json";
  const t0 = Date.now();
  const res = await fetch(u, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* non-JSON body */ }
  return {
    status: res.status,
    ok: res.ok,
    ms: Date.now() - t0,
    rateLimit: res.headers.get("ratelimit-limit"),
    remaining: res.headers.get("ratelimit-remaining"),
    body,
  };
}
