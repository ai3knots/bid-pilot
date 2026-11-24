# syntax=docker/dockerfile:1.7
# Multi-stage build. Targets: `dev` (hot reload, used by docker-compose.yml) and `runtime` (production image).
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-slim AS base
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false

# --- deps: full install (dev + prod) from the lockfile ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# --- dev: source is bind-mounted by compose; runs as the unprivileged `node` user ---
FROM deps AS dev
ENV NODE_ENV=development
USER node
# Call tsx directly: going through `npx` adds a wrapper process that swallows SIGTERM.
CMD ["node_modules/.bin/tsx", "watch", "src/entrypoints/api.ts"]

# --- build: compile TypeScript to dist/ ---
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# --- prod-deps: production dependencies only ---
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# --- runtime: minimal, non-root, no secrets, no source, no dev tooling ---
FROM base AS runtime
ENV NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node drizzle ./drizzle
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/entrypoints/api.js"]
