// Read-only probe for the category calls the per-category bid pricing depends on. Run it yourself, with your own token:
//   node --env-file=backend/.env backend/spikes/categories-probe.mjs
// It makes two read-only calls and prints the SHAPE of each success (key names, types, counts) plus the first few category
// and skill NAMES, which are Freelancer's public catalogue, not your data. It never prints the token or anything of yours.
// Send the output back so the parser in src/infra/freelancer/categoriesApi.ts can be checked against what Freelancer really sends.
import { api } from "./fln.mjs";

/** Key names and value types, to a depth of 4. Strings are shown only as their type and length. */
function shape(v, depth = 0) {
  if (v === null) return "null";
  if (Array.isArray(v)) return depth > 3 ? `array(${v.length})` : { array: v.length, first: v.length ? shape(v[0], depth + 1) : null };
  if (typeof v === "object") {
    if (depth > 3) return "object";
    const keys = Object.keys(v);
    // A map keyed by ids: show the first entry only, so the output stays short.
    if (keys.length > 8 && keys.every((k) => /^\d+$/.test(k))) return { [`map of ${keys.length} ids`]: shape(v[keys[0]], depth + 1) };
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x, depth + 1)]));
  }
  return typeof v === "string" ? `string(${v.length})` : typeof v;
}

const attempts = [
  ["categories with their jobs", "/api/projects/0.1/categories/", { job_details: true }],
  ["categories alone", "/api/projects/0.1/categories/", {}],
  ["jobs (each should name its category)", "/api/projects/0.1/jobs/", { jobs: [3, 9, 14] }],
];

for (const [label, path, params] of attempts) {
  const r = await api("GET", path, { params });
  console.log(`\n== ${label}: GET ${path}  ->  HTTP ${r.status} (${r.ms} ms)  ratelimit ${r.remaining ?? "?"}/${r.rateLimit ?? "?"}`);
  if (!r.ok) {
    console.log(`   error_code=${String(r.body?.error_code ?? "").slice(0, 80)} message=${String(r.body?.message ?? "").slice(0, 160)}`);
    continue;
  }
  console.log(JSON.stringify(shape(r.body?.result ?? r.body), null, 2));
  const result = r.body?.result ?? {};
  const cats = result.categories ?? (Array.isArray(result) ? result : null);
  const first = Array.isArray(cats) ? cats.slice(0, 3) : cats && typeof cats === "object" ? Object.values(cats).slice(0, 3) : [];
  for (const c of first) {
    const jobs = c?.jobs;
    console.log(`   e.g. category id=${c?.id} name=${JSON.stringify(c?.name)} jobs=${Array.isArray(jobs) ? jobs.length : typeof jobs}`);
  }
}
