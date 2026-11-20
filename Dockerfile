# syntax=docker/dockerfile:1
# stash — multi-stage build. glibc (Debian trixie), not alpine: better-sqlite3
# ships prebuilt binaries (prebuilds/), so no compiler or install scripts are
# needed. The server runs its TypeScript directly (Node 26 type stripping).

FROM node:26-trixie-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --ignore-scripts

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY web web
RUN npm run build -w web

FROM node:26-trixie-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server --ignore-scripts

FROM node:26-trixie-slim
ENV NODE_ENV=production \
    PORT=3000 \
    STASH_DB=/data/stash.db \
    STASH_TYPES=/config/types.yaml \
    STASH_WEB_ROOT=/app/web/dist
WORKDIR /app
COPY --from=prod-deps /app/node_modules node_modules
COPY packages/shared packages/shared
COPY server/package.json server/package.json
COPY server/src server/src
COPY server/migrations server/migrations
COPY --from=build /app/web/dist web/dist
COPY config/types.yaml config/types.properties config/bom.yaml config/
RUN chmod +x server/src/cli.ts && ln -s /app/server/src/cli.ts /usr/local/bin/stash \
 && mkdir -p /data /config && chown node:node /data /config
USER node
VOLUME ["/data"]
EXPOSE 3000
# without a mounted /config/types.yaml the bundled catalog (and its labels) is used
CMD ["node", "server/src/main.ts"]
