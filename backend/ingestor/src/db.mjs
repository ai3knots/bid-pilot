// Storage on Node's built-in SQLite (node:sqlite). Nothing to install.
// Each project is stored once, together with its final decision and the reasons for it.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const DEFAULT_DB_URL = new URL("../data/ingestor.sqlite", import.meta.url);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id             INTEGER PRIMARY KEY,   -- Freelancer project id
  first_seen_at  INTEGER NOT NULL,      -- unix seconds
  time_submitted INTEGER,               -- unix seconds, from Freelancer
  lag_seconds    INTEGER,               -- first_seen_at - time_submitted (detection latency)
  title          TEXT,
  type           TEXT,
  currency       TEXT,
  budget_min     REAL,
  budget_max     REAL,
  bid_count      INTEGER,
  skills         TEXT,                  -- JSON array of skill names
  stale          INTEGER NOT NULL DEFAULT 0, -- 1 = older than maxProjectAgeSeconds when first seen (recorded quietly)
  decision       TEXT NOT NULL,         -- 'would_bid' | 'skip'
  stage          INTEGER NOT NULL,      -- 1 = decided on search data, 2 = decided after details call
  reasons        TEXT,                  -- JSON array
  client         TEXT,                  -- JSON summary (country, verification flags, rating), not the full owner_info
  payload        TEXT                   -- JSON of the search result (kept for proposal generation, purged by retention)
);
CREATE INDEX IF NOT EXISTS idx_projects_first_seen ON projects (first_seen_at);

CREATE TABLE IF NOT EXISTS polls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  ok          INTEGER NOT NULL,
  returned    INTEGER,
  new_count   INTEGER,
  would_bid   INTEGER,
  skipped     INTEGER,
  remaining   INTEGER,                  -- search rate-limit remaining
  ms          INTEGER,
  error       TEXT
);
`;

const n = (v) => (v === undefined ? null : v);

export class Store {
  constructor(db) {
    this.db = db;
    this.stmts = {
      has: db.prepare("SELECT 1 AS x FROM projects WHERE id = ?"),
      insert: db.prepare(`INSERT OR IGNORE INTO projects
        (id, first_seen_at, time_submitted, lag_seconds, title, type, currency, budget_min, budget_max, bid_count,
         skills, stale, decision, stage, reasons, client, payload)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
      poll: db.prepare(`INSERT INTO polls (at, ok, returned, new_count, would_bid, skipped, remaining, ms, error)
        VALUES (?,?,?,?,?,?,?,?,?)`),
      purgeProjects: db.prepare("DELETE FROM projects WHERE first_seen_at < ?"),
      purgePolls: db.prepare("DELETE FROM polls WHERE at < ?"),
      since: db.prepare(`SELECT decision, stale, COUNT(*) AS c FROM projects WHERE first_seen_at >= ? GROUP BY decision, stale`),
      lag: db.prepare(`SELECT lag_seconds FROM projects WHERE first_seen_at >= ? AND stale = 0 AND lag_seconds IS NOT NULL ORDER BY lag_seconds`),
    };
  }

  hasProject(id) {
    return !!this.stmts.has.get(id);
  }

  insertProject(r) {
    this.stmts.insert.run(
      r.id, r.firstSeenAt, n(r.timeSubmitted), n(r.lagSeconds), n(r.title), n(r.type), n(r.currency),
      n(r.budgetMin), n(r.budgetMax), n(r.bidCount), JSON.stringify(r.skills ?? []), r.stale ? 1 : 0, r.decision, r.stage,
      JSON.stringify(r.reasons ?? []), r.client ? JSON.stringify(r.client) : null, n(r.payload),
    );
  }

  recordPoll(p) {
    this.stmts.poll.run(p.at, p.ok ? 1 : 0, n(p.returned), n(p.newCount), n(p.wouldBid), n(p.skipped), n(p.remaining), n(p.ms), n(p.error));
  }

  purgeOlderThanDays(days, nowSec) {
    const cutoff = nowSec - days * 86400;
    this.stmts.purgeProjects.run(cutoff);
    this.stmts.purgePolls.run(cutoff);
  }

  /** Decision counts and detection-lag percentiles for rows first seen at or after `sinceSec`. */
  summarySince(sinceSec) {
    const counts = { would_bid: 0, skip: 0, stale: 0 }; // `skip` excludes stale projects
    for (const row of this.stmts.since.all(sinceSec)) {
      if (row.stale) counts.stale += row.c;
      else counts[row.decision] += row.c;
    }
    const lags = this.stmts.lag.all(sinceSec).map((r) => r.lag_seconds);
    const pick = (q) => (lags.length ? lags[Math.min(lags.length - 1, Math.floor(q * lags.length))] : null);
    return { ...counts, lagP50: pick(0.5), lagP95: pick(0.95), lagCount: lags.length };
  }

  close() {
    this.db.close();
  }
}

export function openStore(pathOrUrl = DEFAULT_DB_URL) {
  const isMemory = pathOrUrl === ":memory:";
  const filePath = isMemory ? ":memory:" : pathOrUrl instanceof URL ? fileURLToPath(pathOrUrl) : pathOrUrl;
  if (!isMemory) mkdirSync(dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  // Migration for databases created before the `stale` column existed.
  if (!db.prepare("PRAGMA table_info(projects)").all().some((c) => c.name === "stale")) {
    db.exec("ALTER TABLE projects ADD COLUMN stale INTEGER NOT NULL DEFAULT 0");
  }
  return new Store(db);
}
