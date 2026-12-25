# The API, poller and engine in one always-on container (CLAUDE.md §3, §7.1).
# Node runs the TypeScript sources directly (type stripping), as in development.
FROM node:26.13.1-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@12.17.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
COPY packages/gtfs/package.json packages/gtfs/
COPY packages/campus/package.json packages/campus/
RUN pnpm install --frozen-lockfile --prod --filter @busward/server...

FROM node:26.13.1-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY packages/shared/src packages/shared/src
COPY packages/gtfs/src packages/gtfs/src
COPY packages/campus/src packages/campus/src
COPY data/campus data/campus
# Map tiles and fonts (git-ignored; make them with `pnpm map:tiles` before deploying).
COPY data/map data/map
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle
# §10.4: run as non-root.
USER node
WORKDIR /app/apps/server
EXPOSE 3000
CMD ["node", "src/main.ts"]
