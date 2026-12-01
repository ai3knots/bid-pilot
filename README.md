# BidPilot

Internal Freelancer.com bidding tool: detect matching projects, generate proposals (templates or AI), and place bids assisted or automatically.

| Piece | Where | Docs |
|---|---|---|
| Backend API + workers | [`backend/`](backend/) | [`backend/README.md`](backend/README.md) |
| Product SPA | [`frontend/web/`](frontend/web/) | [`frontend/web/README.md`](frontend/web/README.md) |

## Quick start

1. From the repo root: `docker compose up -d --build` (Postgres `5433`, Redis `6379`, API `3000`).
2. Configure secrets and seed an admin as described in [`backend/README.md`](backend/README.md).
3. API docs: http://localhost:3000/api/v1/docs
4. SPA: `cd frontend/web && npm install && npm run dev` (set `CORS_ORIGIN=http://localhost:5173` on the API).

Updating, running and testing the local Docker stack step by step: [Local Docker](backend/README.md#local-docker-update-run-and-test). The poller and the bid workers are not started by default and never restart on their own.

**Safety:** real bids leave BidPilot only when `BIDS_LIVE` is exactly `true`. Default is simulated recording only; for real bids from your own machine see [Bid for real from local Docker](backend/README.md#bid-for-real-from-local-docker).
