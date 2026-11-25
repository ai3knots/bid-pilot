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

## Notes

- Session cookie `bp_sid` is sent with `credentials: "include"`.
- Bids stay `simulated` until the API has `BIDS_LIVE=true`.
- `frontend/reference-frontend/` is a Bidman scrape for UX reference only; it is not this app.
