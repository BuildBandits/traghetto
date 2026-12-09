# Optional container target (ADR 0013): the same Worker, run by workerd instead of Cloudflare.
# Build from the repository root: docker build -f container/Dockerfile .
FROM node:26-slim AS build
WORKDIR /src
COPY . .
# Node 25+ ships without corepack: install the pnpm version package.json pins.
RUN npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile \
 && pnpm --filter @traghetto/web build \
 && pnpm exec wrangler deploy --dry-run --env="" --outdir /out apps/worker/src/container.ts \
 && cp node_modules/.pnpm/@cloudflare+workerd-linux-*/node_modules/@cloudflare/workerd-linux-*/bin/workerd /out/workerd

FROM node:26-slim
# workerd verifies the provider APIs' TLS certificates against the system store.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir /data && chown node:node /data
WORKDIR /app
COPY --from=build /out/workerd /usr/local/bin/workerd
COPY --from=build /out/container.js /app/worker/container.js
COPY --from=build /src/apps/web/dist /app/apps/web/dist
COPY migrations /app/migrations
COPY container/start.mjs /app/container/start.mjs
ENV CB_MAIN=/app/worker/container.js CB_DATA_DIR=/data PORT=8787
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "/app/container/start.mjs"]
