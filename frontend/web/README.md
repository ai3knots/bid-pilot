# BidPilot web (SPA)

Vite + React + TypeScript + [Chakra UI](https://chakra-ui.com/) (primary) with light Tailwind utilities.

## Run

1. Start the API (`docker compose up -d` from the repo root, or `npm run dev` in `backend/`).
2. Ensure the API allows the SPA origin: `CORS_ORIGIN=http://localhost:5173`.
3. From this folder:

```bash
npm install
npm run dev
```

Open http://localhost:5173 and sign in with the admin created via `npm run cli -- create-admin`.

Optional: `VITE_API_BASE_URL=http://localhost:3000/api/v1` (the default).

## Build

```bash
npm run build
npm run preview
```

## E2E smoke (Playwright)

With API on `:3000` and SPA on `:5173`:

```bash
# credentials from backend/.env.local (ADMIN_EMAIL / ADMIN_PASSWORD) or E2E_EMAIL / E2E_PASSWORD
npm run test:e2e
```

Uses `storageState` auth (`e2e/auth.setup.ts`) and covers every main screen. Freelancer.com requests are blocked in the browser.

## Notes

- Session cookie `bp_sid` is sent with `credentials: "include"`.
- Bids stay `simulated` until the API has `BIDS_LIVE=true` (set for one run in the shell that runs compose: see "Bid for real from local Docker" in `backend/README.md`).
- `frontend/reference-frontend/` is a Bidman scrape for UX reference only; it is not this app.
- Information architecture mirrors Bidman (topbar: My Bids / Search Projects / Bid History; settings rail for skills, templates, filters, pricing, autobid, account). Branding stays BidPilot.

## Parity non-goals (Phase 5)

These Bidman surfaces are intentionally **not** cloned in BidPilot:

- **Purchase / billing / subscription** flows from the scrape
- **In-app Guide / tour** content
- **OAuth login to Freelancer** — BidPilot connects via encrypted personal API token (`POST /accounts`, `PUT /accounts/:id/token`)
- **Sealed project bidding** — matching blocks the sealed upgrade; no UI to opt into it (NDA projects have a manual **Sign NDA and bid** button in Search Projects; autobid never bids on them)
- Scraped personal identifiable content from the reference frontend

If a Bidman screen exists only for those areas, BidPilot keeps API-backed equivalents (or omits them) instead of pixel-cloning.
