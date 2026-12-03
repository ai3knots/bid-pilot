# BidPilot backend

TypeScript (strict), Express 5, PostgreSQL + Drizzle, Redis. Architecture and phases: `Docs/BidPilot – Technical Architecture.md` and the approved plan. `ingestor/` is the earlier dry-run code, kept as reference and excluded from this package's build, lint and tests. Live-API probe scripts (`spikes/`) and one-off account set-up scripts (`scripts/`) stay on the maintainer's machine and are not in the repository.

**Status: the API for the front end.** Beyond ingestion, matching and the bid pipeline, the backend now has what the screens need: a feed with suggested prices and filters, bid history with detail, stats and a spreadsheet export, an activity log, autobid schedules, a skill catalog, import of bids placed by hand on freelancer.com, remember-me and two-factor sign-in. Everything is described, with its errors, at `/api/v1/docs`.

**No real bid can be placed unless `BIDS_LIVE` is exactly `true`.** By default the bid gateway only records what it would have sent (status `simulated`). No Compose file sets it to true: both pass the value from the shell that runs compose, defaulting to false (see "Bid for real from local Docker" below). Reads from Freelancer are always real: the poller makes read-only calls with the stored token.

## API documentation (Swagger)

With the stack running, open **http://localhost:3000/api/v1/docs**. The raw OpenAPI 3.1 document is at `/api/v1/docs/openapi.json` (import it into Postman or a client generator). To try a call: open `POST /auth/login`, press **Try it out**, enter your admin email and password and Execute; the browser then keeps the session cookie and every other operation works. Placing a bid there is recorded as `simulated` unless `BIDS_LIVE` is true (the page says which).

It is generated from the running routers and their Zod validation schemas, so paths, methods, parameters and request bodies cannot drift from the code. The wording lives in `src/docs/catalog.ts`; `test/unit/openapi.test.ts` fails if a route has no entry or an entry has no route, so a new endpoint must be described. Responses are described in words, not schemas, because the services return plain objects. It is on in development and off in production unless `API_DOCS=true`. The page is served from this process (`swagger-ui-dist`), with the default Content-Security-Policy unchanged. State-changing "Try it out" calls are allowed from this API host and from `CORS_ORIGIN` (the SPA); other browser origins are rejected.

## AI proposals (off by default)

Set `LLM_PROVIDER` to `anthropic`, `openai`, `gemini` or `groq`, plus `LLM_API_KEY` and `LLM_MODEL` (for Gemini, e.g. `gemini-2.5-flash`; for Groq, e.g. `openai/gpt-oss-20b`). Start-up refuses a provider without a key and model. Put these in `backend/.env.keys` when using Compose (that file is the only secrets file the API container reads), or in `backend/.env` when running `npm run dev` on the host. Every AI failure, and every AI proposal that fails the quality guard, falls back to a template bid, so AI never blocks a bid. `LLM_MAX_CALLS_PER_HOUR` caps provider calls. **Groq:** check your key and model first: `GET https://api.groq.com/openai/v1/models` lists the models your key can use, then send one tiny chat request with the model you chose. Groq's reasoning models (`openai/gpt-oss-*`, `qwen/*`) spend part of the output cap thinking, and left alone they often return an empty answer: measured on 2026-11-26, `openai/gpt-oss-120b` answered 2 of 6 real proposal prompts at the default 700-token cap. A failed call makes a proposal fall back to a template, and makes an AI project match fail closed and stop the bid. So the adapter sends `reasoning_effort: "low"` for `openai/gpt-oss-*` and `"none"` for `qwen/*` (verified live: `openai/gpt-oss-20b` and `qwen/qwen3.8-27b` answered 6 of 6, in about half a second). Models on Groq's free tier change: `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` were Enterprise-only when checked, so list what your key can use with the models call above. Groq's base limits are small (for example 30 requests and 8K tokens per minute on `openai/gpt-oss-120b`), and a 429 is a retryable failure that also falls back to a template. Smoke with `POST /accounts/:id/projects/:projectId/preview-bid` and `{ "mode": "ai" }` on a few stored projects and read the drafts before relying on AI for live bids.

## Front-end SPA

The product UI lives in `frontend/web` (Vite + React + Chakra). For cookie auth from the browser:

1. Set `CORS_ORIGIN=http://localhost:5173` for the API (Compose: add it under the `api` service `environment`, or export it before `docker compose up`; host `npm run dev`: put it in `backend/.env`).
2. From `frontend/web`: `npm install` then `npm run dev` (default `http://localhost:5173`).
3. The SPA calls `http://localhost:3000/api/v1` with `credentials: "include"` so the `bp_sid` session cookie is sent.

See `frontend/web/README.md` for SPA details.

## Smoke test (Swagger)

With the stack up and an admin created:

1. Open **http://localhost:3000/api/v1/docs**.
2. `POST /auth/login` with the admin email and password (Try it out → Execute).
3. `GET /accounts`, note an account id, then `GET /accounts/{id}/projects` (feed), `POST .../projects/{projectId}/preview-bid`, and `POST .../projects/{projectId}/bids` with `{}` — expect status `simulated` while `BIDS_LIVE` is not true.
4. `GET /accounts/{id}/activity?month=YYYY-MM` for the activity log.

## The processes

| Process | Command | What it does | Compose |
|---|---|---|---|
| API | `npm run dev` | HTTP, login, settings, feed, preview, history, kill switch | default |
| Poller | `worker-ingest` | one active copy (Redis lease): search, store, match, schedule bids | `--profile ingest` |
| Bid worker | `worker-bid` | runs the delayed bid jobs | `--profile bidding` |
| Ops worker | `worker-ops` | re-creates lost jobs, closes abandoned reservations, expires autobid time limits | `--profile bidding` |

`docker compose --profile ingest up -d worker-ingest` starts the poller; stop it with `docker compose --profile ingest stop worker-ingest`. `npm run ingest:once` does a single poll and prints a summary. Autobid does nothing until an account is set to `auto` mode **and** its autobid setting is enabled.

### The poller's token

By default the poller borrows the first active account's token, so polling spends that account's rate budget and stops if the account does. To avoid that, give it a **system token** that belongs to no connected account: put `INGEST_FLN_TOKEN=<token>` in `backend/.env.ingest` (git-ignored; Compose gives that file to `worker-ingest` only, never to the API) and restart the worker. In production Compose set `INGEST_FLN_TOKEN` in the environment; only `worker-ingest` receives it. With a system token set the poller uses it and nothing else: if Freelancer refuses it the poll fails (recorded as `HTTP_401`), no account's token is borrowed, and the administrator sees it on Account & Security and in the top bar. Replace the token and restart the worker. Use a token from a separate Freelancer user if you can: whether Freelancer counts limits per token or per user is unverified. Every call made with it is counted under its own budget (`system:ingest`).

After adding a dependency, refresh the development `node_modules` volume: `docker volume rm bidpilot_backend_node_modules`, then `docker compose up -d --build`.

## Local Docker: update, run and test

The development stack is `docker-compose.yml` (the production override is a separate file). `BIDS_LIVE` comes from the shell that runs compose and defaults to `false`, so a plain `docker compose up` records bids as `simulated` and sends nothing. To bid for real from this machine see "Bid for real from local Docker" below.

| Service | What it is | Starts with |
|---|---|---|
| `postgres` (host 5433), `redis` (6379) | data, queues, kill switch, sessions | `docker compose up -d` |
| `migrate` | applies the migrations, then exits | `docker compose up -d` |
| `api` (3000, hot reload) | HTTP API and Swagger | `docker compose up -d` |
| `worker-ingest` | the poller: **real read-only Freelancer calls** with the stored token | `--profile ingest` |
| `worker-bid`, `worker-ops` | bid queue, housekeeping (the ops worker also reads your account's bids from Freelancer every 5 minutes) | `--profile bidding` |

The three workers are never restarted automatically, not even when Docker Desktop starts, so nothing reaches Freelancer unless you start it. The SPA is not a container: run it with `npm run dev` in `frontend/web`.

### Update after pulling new code

```
docker compose --profile ingest --profile bidding down         # removes containers, keeps the database (never add -v)
docker volume rm bidpilot_backend_node_modules                 # only when package.json or package-lock.json changed
docker compose --profile ingest --profile bidding build        # rebuilds every backend image
docker compose up -d                                           # starts postgres, redis, migrate (runs new migrations) and the API
```

Check it worked: `docker compose ps` shows `api` healthy, `docker compose logs migrate` ends with "migrations up to date", and http://localhost:3000/health/ready answers 200. Edits under `backend/src` reload the API by themselves; the workers do not reload, so after changing worker-side code run `docker compose restart worker-bid` (and `worker-ops` / `worker-ingest` if they are running). `docker compose down -v` deletes the database and Redis data: use it only to start from nothing.

### Run it

1. `docker compose up -d`, then the first-time setup below if the database is new (secrets files, `create-admin`, `seed-account`).
2. `cd frontend/web && npm install && npm run dev`, open http://localhost:5173 and sign in.
3. To see projects arrive, start the poller and the bid workers, and stop them when you are done:
   ```
   docker compose --profile ingest --profile bidding up -d worker-ingest worker-bid worker-ops
   docker compose --profile ingest --profile bidding stop worker-ingest worker-bid worker-ops
   ```
   The poller spends the Freelancer token's rate budget. Do not run it locally at the same time as the production poller with the same token (whether Freelancer counts limits per token or per user is unverified).
4. To try autobid end to end: set the account to `auto`, turn autobid on (Settings > Autobidding) and wait for a match that arrives after you turned it on. The bid shows up in Bid History as `simulated`.

### Bid for real from local Docker

Only the processes that send bids need the flag: the **API** (manual bids: Place Bid, a skill link, Customize) and **worker-bid** (autobid). Set it for one run in the shell, recreate those services, and unset it when you are done:

```
$env:BIDS_LIVE = "true"                                               # PowerShell; this shell only
docker compose --profile bidding up -d --force-recreate api           # manual bids are now real
docker compose --profile bidding up -d --force-recreate worker-bid    # only if you want autobid to send for real too
docker compose exec api printenv BIDS_LIVE                            # must print: true
Remove-Item Env:BIDS_LIVE                                             # unset it in this shell
docker compose up -d --force-recreate api                             # back to simulated (the next plain "up" does the same)
```

The API log says which gateway it uses ("live" or "recording only"), and a bid placed for real has the status `placed` instead of `simulated`. What to know before you do:

- Your local database holds an account with its own encrypted Freelancer token, so a real bid goes out from **that** account. Check the account label in the top bar first.
- If production bids from the same account, do not turn autobid on in both places. Before sending, the live gateway asks Freelancer whether the account already has a bid on the project, so a second bid on the same project is stopped, but two stacks racing each other still waste bids and the monthly allowance. Prefer manual bids locally, and keep autobid on in one place only.
- The kill switch is per stack (it lives in each stack's Redis); turning it on in production does not stop the local one.

### Test it

- **Automated, no Docker:** `npm run verify` in `backend/` (typecheck, lint, layer rules, unit tests). **With Docker running**, from PowerShell: `npm run test:integration` (real PostgreSQL and Redis through Testcontainers, its own database, so it never touches your local data). Frontend: `npm run lint` and `npm run build` in `frontend/web`.
- **By hand, per feature:**
  - *Skill set prices:* Settings > Skill Sets (make a set), then Settings > Bid Price > Add skill, skill set or category > Skill set; set one price. `Search Projects` > Preview on a project with one of its skills: the plan's price source is "Skill set price". Add a skill to the set and preview again: it applies there too.
  - *AI only:* Settings > AI Bids Settings > "Bid with AI only". It needs an AI provider (`LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` in `backend/.env.keys`, then `docker compose --profile bidding up -d --force-recreate api worker-bid` so they read it); with none, no automatic or quick bid is made, by design. Preview with `{ "mode": "ai" }` in Swagger to read a draft.
  - *On-site filter:* covered by `test/unit/onsite.test.ts`; in the feed, a skipped project lists "the project seems to need physical presence" among its reasons.
  - *Retries and refusals:* the local gateway never fails, so these are tested by the integration suite (`test/integration/bidding.integration.test.ts`), not by hand.
- **End to end in the browser:** `npm run test:e2e` in `frontend/web` needs the API on :3000 and the SPA on :5173, and an admin that has an account (credentials from `E2E_EMAIL`/`E2E_PASSWORD`).

## First-time setup (development)

1. `docker compose up -d --build` from the repository root (PostgreSQL on host port 5433, Redis on 6379, API on 3000).
2. Create two git-ignored files in `backend/`:
   - `.env.keys`: `TOKEN_ENC_KEY=<32 random bytes, base64>` and `TOKEN_ENC_KEY_ID=k1`. **Back it up**: without it stored tokens cannot be decrypted. Compose gives it to the API.
   - `.env.local`: `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+ characters), `ACCOUNT_LABEL`, and host-side `DATABASE_URL` / `REDIS_URL`. Only the CLI reads it.
3. Put `FLN_TOKEN` in `backend/.env` (never given to a container).
4. `npm run cli -- create-admin`, then `npm run cli -- seed-account`.
5. Everyone else is added in the app, by an administrator, on **Settings → Users** (see below).

### People and roles

There are two roles. An **administrator** manages people and sees the kill switch; an **operator** uses their own Freelancer accounts and nothing else. The administrator creates a person (email, a temporary password, a role), optionally connecting a Freelancer account with its token at the same time. The person must replace the temporary password the first time they sign in: until they do, every call except `GET /auth/me` and `POST /auth/change-password` answers 412 `PASSWORD_CHANGE_REQUIRED`. Each person sees only their own accounts (another person's account answers 404, administrators included; the administrator has a separate overview with no tokens in it). Operators can rename their account, change its settings and replace its token; only an administrator connects an account. Disabling a person signs them out everywhere, closes their live event streams and pauses their active accounts (resuming them when the person is enabled again); the last active administrator can be neither disabled nor demoted. Resetting a password signs the person out and makes them choose a new one; resetting two-factor turns it off so they can set it up again. All of it is audited. Every account's actions (bids, skill and profile sync, bid import) use that account's own token; only the shared poller uses the system token.

CLI commands print ids, labels, counts and dates only, never secrets: `create-admin`, `reset-admin-password`, `reset-2fa` (turns two-factor sign-in off for someone who lost their phone), `seed-account`, `list-accounts`.

## Commands (run in `backend/`)

| Command | What it does |
|---|---|
| `npm run verify` | typecheck, lint, layer rules, unit tests (no Docker needed) |
| `npm run test:unit` | unit tests only |
| `npm run test:integration` | real PostgreSQL and Redis through Testcontainers (Docker must be running) |
| `npm run db:generate` | write a new SQL migration after changing a `*.schema.ts` |
| `npm run db:check` | confirm the committed migrations are consistent |
| `npm run build` | compile to `dist/` |
| `npm run cli -- <command>` | operator commands above |
| `npm run ingest:once` | one poll cycle against Freelancer using the vaulted token |

**Recommended check before a pull request:** `npm run verify`, then `npm run test:integration` if Docker is available.

Production: `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` with `POSTGRES_PASSWORD` and `TOKEN_ENC_KEY` set in the environment. Keep `BIDS_LIVE` unset or `false` unless you intentionally want real Freelancer bids.

## API (all under `/api/v1`, JSON, session cookie)

`POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password`; `GET|POST /accounts`, `GET|PATCH /accounts/:id`, `PUT /accounts/:id/token`; and under `/accounts/:accountId/`: `skills` (+ `/sync`, `/priority`), `skill-sets`, `template-categories` (+ `/defaults`, `/:id/move`), `templates`, `ai-templates`, `autobid`, `filters/:kind` (`bid` or `ai`), `pricing` (+ `/price-rules`, `/period-rules`), `projects` (the feed, newest first, cursor-paged; `POST /:projectId/preview-bid` generates a draft and sends nothing; `POST /:projectId/bids` places a bid: `{}` is Place Bid, `{ skillId }` a skill link, `{ text, amount, periodDays }` Customize; send an `Idempotency-Key` header to make a repeated request harmless), `bids` (history, `/allowance`). `GET /events` is a server-sent event stream (`project.matched`, `bid.result`; `?accountId=` filters). Manual bids are recorded, not sent, while `BIDS_LIVE` is off. Previews and bids take an optional `mode` (`auto`, `ai` or `basic`); `POST /ai-templates/wizard` turns the setup answers into an AI template draft. Administrators also have `GET|PUT|DELETE /admin/kill-switch` (global, or `accountId` for one account), `GET|POST /admin/users`, `PATCH /admin/users/:id` (role, disabled), `POST /admin/users/:id/reset-password`, `/reset-2fa` and `/accounts` (connect a Freelancer account for that person), `GET /admin/accounts` and `GET /admin/poller`; `POST /accounts` is administrators only. Success is `{ data, meta }`, failure is `{ error: { code, message, details?, requestId } }`. Another user's account answers 404.

## What the screens can call (summary; the exact shapes are in Swagger)

- **NDA projects** `POST /projects/:projectId/bids` with `nda: { accept: true, fullName, address, city, state, phone, country }` signs the project's NDA in that name and then bids (manual only; a legal agreement; nothing is signed while `BIDS_LIVE` is off; never yet run against live Freelancer). `GET /bids/nda-signer` returns the details last used. The ingest worker emails `NDA_ALERT_EMAIL` about every new NDA project when the `SMTP_*` variables are set (see `.env.example`; locally put them in `backend/.env.ingest`).

- **Feed** `GET /accounts/:id/projects`: link, language, listing flags, client city, `myBid`, `suggested` price (an estimate worked out without calling Freelancer) and `aiEligible`; filters `projectType`, `listing`, `aiMismatch`. `GET /projects/lookup?link=` answers "why was this project not picked?" from stored projects.
- **Bids** `GET /bids` (date range, time zone, total; narrow with `status` = placed, simulated, failed, pending, withdrawn or vanished, `mode` = auto, manual or external, and `q`; each row has `state`, a plain-words `reason` for a failed bid, `priceSource`, `skill` and `profile`), `GET /bids/summary` (counts per state, sealed/AI counts and the average per currency, for the same dates, mode and search), `GET /bids/:id` (the proposal and every attempt, each with a plain-words message), `GET /bids/stats` (per day; also the AI log), `GET /bids/export` (.xlsx, at most 31 days and 5000 rows; the same narrowing, and `status=all` adds failed and pending bids). Bids placed directly on freelancer.com are read back every five minutes and shown as "Custom Bid", with the profile they were made with when Freelancer says so; they never count toward the allowance.
- **Settings** bulk `PATCH /skills`, `GET /skills/catalog?q=`, partial `PATCH /filters/:kind` (also excluded languages, currencies and keywords, and AI filters that inherit from the account's), `GET /pricing/budget-tiers`, prices in a project's own currency, skill and category prices (`GET|PUT /pricing/scoped-rules`: fixed prices for a budget range, project type and currency, set for one skill or one Freelancer category; the price of a bid is the first that applies of the skill's price, its category's price, the account-wide fixed price, then the formula; `GET /pricing/categories` and `POST /pricing/categories/refresh` hold and load Freelancer's skill-to-category list, and category prices apply only once it is loaded), Sealed Bids (`GET|PUT /bids/settings` with `sealedBids`: every bid, by autobid or by hand, is sent with `sealed: true`; **not yet verified against the live API**, and BidPilot cannot see Freelancer's sealed-bid allowance), `GET /setup-checks`, `POST /templates/preview`, `GET /meta/catalogs`.
- **Autobid schedules** `GET|POST /autobid/schedules`, `PUT|DELETE /autobid/schedules/:id`: a weekly start time in a time zone, with its own time and bid limits. The ops worker starts due schedules once a day (a 30-minute catch-up window) and never takes over autobidding that is already running.
- **Profiles** `GET /accounts/:id/profiles`, `POST /profiles/sync` (Refresh Profiles), `PUT /profiles/:profileId/description` (a custom description for AI matching; `null` restores Freelancer's), `GET|PUT /profiles/ai-match` (the autobid switch). Bids carry `profile`: the sub-profile linked by skill (alphabetically first when several share one). The profile reads and sending `profile_id` when creating a bid are verified live (checked with local probe scripts that are not in the repository; one real bid on 2026-11-26 read back with the same `profile_id`).
- **Activity** `GET /accounts/:id/activity?month=`: what happened, worded for people, Important or Other.
- **Sign-in** `rememberMe` at login (`SESSION_REMEMBER_TTL_SECONDS`, 30 days). Two-factor: `POST /auth/2fa/setup`, `/enable`, `/disable`; a sign-in then answers `{ twoFactorRequired, challengeId }` and finishes with `POST /auth/2fa/verify`. Codes are standard TOTP (RFC 6238, checked against its published test vectors); a code and each recovery code work once.

## Rules worth knowing
- Never `drizzle-kit push`. Migrations are generated, reviewed, committed and applied by `src/entrypoints/migrate.ts`.
- Layer rules are enforced by `npm run deps:check` and ESLint; a test proves they fail on bad code (`test/fixtures/architecture`).
- Secrets never reach logs or responses: Pino redacts tokens, passwords, cookies and connection strings; config errors name the variable, never its value; tokens are AES-256-GCM encrypted and bound to their account; session ids are stored only as hashes. Integration tests assert all of this over a full run.
- On Windows, run Vitest from PowerShell or cmd. From Git Bash it fails with `Cannot read properties of undefined (reading 'config')` (the working-directory path casing creates two copies of the module).
- `npm audit` reports moderate issues only in dev tooling (`drizzle-kit`'s bundled esbuild, `testcontainers`' glob). Production dependencies report none. `npm audit fix --force` would downgrade these tools, so it is not applied.
