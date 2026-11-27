# syntax=docker/dockerfile:1.7
# Production image for the web app: the Vite build served by nginx, with /api/ forwarded to the API container.
# Built by docker-compose.prod.yml (service `web`). The API address is compiled into the app: the default is the
# same origin (/api/v1), so one image works for any domain.
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY index.html tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts ./
COPY public ./public
COPY src ./src
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build \
 && chmod -R a+rX dist
# ^ Source files keep their mode when copied (Vite copies public/ as it finds it). On a host whose checkout is
#   owner-only (umask 077), nginx's non-root user could not read them, so make the output readable.

# nginx-unprivileged listens on 8080 and runs as a non-root user.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# --chmod: the config must be readable by that user whatever the mode of the checkout.
COPY --chmod=0644 nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
