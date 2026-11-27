// Freelancer's categories: each category groups related skills ("jobs"). BidPilot reads them once to know which category a
// skill belongs to, so a bid price can be set for a whole category as well as for one skill.
//
// Verified live on 2026-11-27 with spikes/categories-probe.mjs: `GET /projects/0.1/categories/?job_details=true` answers
// `result.categories`, a list of { id, name } (18 of them), and `result.jobs`, a map from category id to the list of jobs in
// that category ({ id, name, category, seo_url, ... }; about 1,260 jobs in all, and a category may have none). Without
// `job_details`, `result.jobs` is null. The rate limit seen on the response headers is 50 a minute and 500 an hour.
// The parser also accepts jobs placed inside each category, or categories as a map keyed by id, in case the shape changes, and
// counts what it could not read rather than guessing: a category with no readable id or name, or a job with no id, is skipped.
import { sanitizeText } from "../../shared/domain/sanitize.js";
import type { FreelancerReader } from "./reader.js";

export interface FlnCategory {
  id: number;
  name: string;
  /** The Freelancer ids of the skills (jobs) in this category. */
  skillIds: number[];
}

export interface FlnCategories {
  categories: FlnCategory[];
  /** Entries that could not be read (no usable id or name). */
  unreadable: number;
}

/** The request (documented, `basic` scope): the categories, each with the jobs in it. */
export const categoriesQuery = { job_details: true } as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const asId = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

function jobIdsOf(raw: unknown): number[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : [];
  const ids = new Set<number>();
  for (const item of list) {
    const id = asId(item) ?? (isRecord(item) ? asId(item["id"]) : null);
    if (id !== null) ids.add(id);
  }
  return [...ids];
}

/** Reads the body of the categories call. Pure: the shape in, the categories out. */
export function parseCategories(body: unknown): FlnCategories {
  const result = isRecord(body) ? body["result"] : undefined;
  const raw = isRecord(result) ? result["categories"] : undefined;
  const entries: [string | null, unknown][] = Array.isArray(raw) ? raw.map((c) => [null, c]) : isRecord(raw) ? Object.entries(raw) : [];
  // The verified shape: the jobs of each category are in `result.jobs`, keyed by category id.
  const jobsByCategory = isRecord(result) && isRecord(result["jobs"]) ? result["jobs"] : {};

  const out: FlnCategory[] = [];
  let unreadable = 0;
  const seen = new Set<number>();
  for (const [key, c] of entries) {
    if (!isRecord(c)) {
      unreadable += 1;
      continue;
    }
    const id = asId(c["id"]) ?? (key !== null && /^\d+$/.test(key) ? asId(Number(key)) : null);
    const name = typeof c["name"] === "string" ? sanitizeText(c["name"], 120) : "";
    if (id === null || !name || seen.has(id)) {
      if (id === null || !name) unreadable += 1;
      continue;
    }
    seen.add(id);
    out.push({ id, name, skillIds: jobIdsOf(jobsByCategory[String(id)] ?? c["jobs"]) });
  }
  return { categories: out, unreadable };
}

export async function fetchCategories(reader: FreelancerReader): Promise<FlnCategories> {
  const res = await reader.get<unknown>("/api/projects/0.1/categories/", categoriesQuery);
  return parseCategories(res.body);
}
