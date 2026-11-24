# BidPilot ingestor (dry run)

Polls Freelancer for the newest projects that match the account's skills, filters them, and prints one line per decision: **WOULD BID** or **SKIP** with the reasons. **It places no bids.** The client in `src/flnClient.mjs` has only a `get` method on purpose.

Zero dependencies. Needs Node 24 or newer (uses the built-in `node:sqlite` and `--env-file`).

## Run

From `backend/ingestor/`:

```
npm start                 # poll every 15 s until Ctrl+C
npm run once              # one poll, then exit
npm start -- --polls 5    # five polls, then exit
npm start -- --verbose    # also print a line for every poll (default: first poll, polls with news, every 20th poll)
npm test                  # unit tests, no network
```

From the repository root: `npm --prefix backend/ingestor start`.

The token is read from `FLN_TOKEN` in `backend/.env` (see `backend/.env.example`). It is never printed or logged. `FLN_BASE` is optional and defaults to `https://www.freelancer.com`.

## How a poll works

1. One search call for the newest projects with any of the account's skills (`sort_field=time_updated`).
2. Projects already stored are ignored. Projects older than `maxProjectAgeSeconds` are stored quietly (counted as "too old to bid", not printed).
3. **Stage 1** (search data only): type, age, local, hire-me, seller KYC, NDA/sealed/non-public/qualified, bid count, matching skill, excluded skill, budget in USD.
4. For survivors, **one batched details call** (`owner_info` + `upgrade_details`).
5. **Stage 2**: Preferred-only (`pf_only`), client verification flags, rating, country.
6. The decision and its reasons are stored in `data/ingestor.sqlite` and printed.

If the details call fails, nothing is stored for those candidates and they are retried on the next poll.

## Configuration

Edit `config/ingestor.config.json` (validated at start-up; a bad value stops the run with a clear message). Notes:

- `pollIntervalSeconds` cannot go below 10: search and project details share one rate-limit budget (1000 calls per hour per token).
- `skills.source: "account"` uses the skills on the Freelancer profile. Set `skills.includeIds` to override, and `excludeIds` / `excludeNames` to block skills. An excluded skill always blocks a project.
- `skills.minMatchingSkills` (default 1) and `skills.minMatchRatio` (default 0, range 0 to 1) tighten how well a project must fit. One matching skill is enough for the platform to accept a bid, but it can be a poor fit: a "school e-commerce platform" matched on a single AI skill. WOULD BID lines show `(k/n match)` so you can tune these. Try `minMatchingSkills: 2` or `minMatchRatio: 0.34`.
- `budget.*` is compared in USD against the top of the project's budget range, converted with the project's own `currency.exchange_rate`.
- `client.minRating` is `null` (off) by default. The scale of Freelancer's `overall` rating has not been verified. A client with `overall` 0 is treated as unrated.
- Empty `includeCountries` means all countries. Country codes are not case sensitive.

## Reading the output

```
2026-11-24T12:26:32.000Z WOULD BID #40833457 | "Title" | fixed 250-750 CAD | skills: Web Development (1/3 match) | client: AE pay=Y email=Y dep=N id=N rating=none | posted 293s ago
2026-11-24T12:26:34.018Z poll #1 ok | returned 50, new 50 (1 would bid, 0 skipped, 49 too old to bid) | rate-limit remaining 199 | 1272 ms
```

At exit it prints the detection lag (seen minus posted) for projects that appeared after the first poll. The first poll is excluded because those projects were posted before the program started.

## Data

`data/` is git-ignored. It holds the project descriptions (needed later for proposal generation) and a short client summary only, not the full client record. Rows older than `retentionDays` are deleted at start-up.

## Not built yet

Placing bids, proposal generation, price and period rules, bid-allowance pre-flight check, token expiry tracking, the UI. See `Docs/BidPilot – Technical Architecture.md`.
