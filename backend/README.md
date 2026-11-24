# BidPilot backend

TypeScript (strict), Express 5, PostgreSQL + Drizzle, Redis. Architecture and phases: `Docs/BidPilot – Technical Architecture.md` and the approved plan. `ingestor/` and `spikes/` are the earlier dry-run code, kept as reference and excluded from this package's build, lint and tests.

**Status: Phase 3 (ingestion and the bid pipeline).** On top of Phase 2 (login, token vault, accounts and all configuration modules) the backend now polls Freelancer, matches projects per account, serves the project feed, previews bids, and runs a delayed-job bid pipeline with limits, locks, retries and a kill switch.

**No real bid can be placed unless `BIDS_LIVE` is exactly `true`.** By default the bid gateway only records what it would have sent (status `simulated`). No Compose file sets it to true, and the live gateway has never been run against Freelancer. Reads from Freelancer are always real: the poller makes read-only calls with the stored token.

## AI proposals (off by default)

Set `LLM_PROVIDER` (`anthropic` or `openai`), `LLM_API_KEY` and `LLM_MODEL` to turn them on; start-up refuses a provider without a key and model. Every AI failure, and every AI proposal that fails the quality guard, falls back to a template bid, so AI never blocks a bid. `LLM_MAX_CALLS_PER_HOUR` caps provider calls. **The adapters have not been run against a real provider yet:** try `POST /accounts/:id/projects/:projectId/preview-bid` with `{ "mode": "ai" }` on a few real projects and read the proposals before relying on it.

## The processes

| Process | Command | What it does | Compose |
|---|---|---|---|
| API | `npm run dev` | HTTP, login, settings, feed, preview, history, kill switch | default |
| Poller | `worker-ingest` | one active copy (Redis lease): search, store, match, schedule bids | `--profile ingest` |
| Bid worker | `worker-bid` | runs the delayed bid jobs | `--profile bidding` |
| Ops worker | `worker-ops` | re-creates lost jobs, closes abandoned reservations, expires autobid time limits | `--profile bidding` |

`docker compose --profile ingest up -d worker-ingest` starts the poller; stop it with `docker compose --profile ingest stop worker-ingest`. `npm run ingest:once` does a single poll and prints a summary. Autobid does nothing until an account is set to `auto` mode **and** its autobid setting is enabled.

After adding a dependency, refresh the development `node_modules` volume: `docker volume rm bidpilot_backend_node_modules`, then `docker compose up -d --build`.

## First-time setup (development)

1. `docker compose up -d --build` from the repository root (PostgreSQL on host port 5433, Redis on 6379, API on 3000).
2. Create two git-ignored files in `backend/`:
   - `.env.keys`: `TOKEN_ENC_KEY=<32 random bytes, base64>` and `TOKEN_ENC_KEY_ID=k1`. **Back it up**: without it stored tokens cannot be decrypted. Compose gives it to the API.
   - `.env.local`: `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+ characters), `ACCOUNT_LABEL`, and host-side `DATABASE_URL` / `REDIS_URL`. Only the CLI reads it.
3. Put `FLN_TOKEN` in `backend/.env` (never given to a container).
4. `npm run cli -- create-admin`, then `npm run cli -- seed-account`.

CLI commands print ids, labels, counts and dates only, never secrets: `create-admin`, `reset-admin-password`, `seed-account`, `list-accounts`.

## Commands (run in `backend/`)

| Command | What it does |
|---|---|
| `npm run verify` | typecheck, lint, layer rules, unit tests (no Docker needed) |
| `npm run test:integration` | real PostgreSQL and Redis through Testcontainers (Docker must be running) |
| `npm run db:generate` | write a new SQL migration after changing a `*.schema.ts` |
| `npm run db:check` | confirm the committed migrations are consistent |
| `npm run build` | compile to `dist/` |
| `npm run cli -- <command>` | operator commands above |

Production: `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` with `POSTGRES_PASSWORD` and `TOKEN_ENC_KEY` set in the environment.

## API (all under `/api/v1`, JSON, session cookie)

`POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password`; `GET|POST /accounts`, `GET|PATCH /accounts/:id`, `PUT /accounts/:id/token`; and under `/accounts/:accountId/`: `skills` (+ `/sync`, `/priority`), `skill-sets`, `template-categories` (+ `/defaults`, `/:id/move`), `templates`, `ai-templates`, `autobid`, `filters/:kind` (`bid` or `ai`), `pricing` (+ `/price-rules`, `/period-rules`), `projects` (the feed, newest first, cursor-paged; `POST /:projectId/preview-bid` generates a draft and sends nothing; `POST /:projectId/bids` places a bid: `{}` is Place Bid, `{ skillId }` a skill link, `{ text, amount, periodDays }` Customize; send an `Idempotency-Key` header to make a repeated request harmless), `bids` (history, `/allowance`). `GET /events` is a server-sent event stream (`project.matched`, `bid.result`; `?accountId=` filters). Manual bids are recorded, not sent, while `BIDS_LIVE` is off. Previews and bids take an optional `mode` (`auto`, `ai` or `basic`); `POST /ai-templates/wizard` turns the setup answers into an AI template draft. Administrators also have `GET|PUT|DELETE /admin/kill-switch` (global, or `accountId` for one account). Success is `{ data, meta }`, failure is `{ error: { code, message, details?, requestId } }`. Another user's account answers 404.

## Rules worth knowing
- Never `drizzle-kit push`. Migrations are generated, reviewed, committed and applied by `src/entrypoints/migrate.ts`.
- Layer rules are enforced by `npm run deps:check` and ESLint; a test proves they fail on bad code (`test/fixtures/architecture`).
- Secrets never reach logs or responses: Pino redacts tokens, passwords, cookies and connection strings; config errors name the variable, never its value; tokens are AES-256-GCM encrypted and bound to their account; session ids are stored only as hashes. Integration tests assert all of this over a full run.
- On Windows, run Vitest from PowerShell or cmd. From Git Bash it fails with `Cannot read properties of undefined (reading 'config')` (the working-directory path casing creates two copies of the module).
- `npm audit` reports moderate issues only in dev tooling (`drizzle-kit`'s bundled esbuild, `testcontainers`' glob). Production dependencies report none. `npm audit fix --force` would downgrade these tools, so it is not applied.
