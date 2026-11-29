ARG NODE_BASE=node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94
FROM ${NODE_BASE} AS base
WORKDIR /stand
ENV TZ=UTC NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/protocol/package.json packages/protocol/
COPY experiment/package.json experiment/

FROM base AS api-build
RUN npm ci --workspace @lab4/api
COPY packages/protocol/ packages/protocol/
COPY apps/api/ apps/api/
RUN npm run build -w @lab4/api && npm prune --omit=dev --workspace @lab4/api

FROM base AS web-build
RUN npm ci --workspace @lab4/web
COPY packages/protocol/ packages/protocol/
COPY apps/web/ apps/web/
RUN npm run build -w @lab4/web && npm prune --omit=dev --workspace @lab4/web

FROM base AS runner-build
RUN npm ci --omit=dev --workspace @lab4/experiment
COPY packages/protocol/ packages/protocol/
COPY experiment/ experiment/
COPY fixtures/ fixtures/

FROM ${NODE_BASE} AS runtime
WORKDIR /stand
ENV NODE_ENV=production TZ=UTC NEXT_TELEMETRY_DISABLED=1
USER node

FROM runtime AS api
COPY --from=api-build /stand /stand
CMD ["node", "apps/api/dist/main.js"]

FROM runtime AS web
COPY --from=web-build /stand /stand
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "@lab4/web"]

FROM runtime AS runner
COPY --from=runner-build /stand /stand
CMD ["node", "experiment/run.mjs"]
