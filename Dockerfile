# One image for all Node services; the compose file picks the entrypoint.
# Debian (not Alpine): the Kafka client ships prebuilt glibc binaries.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/bus/package.json packages/bus/
COPY packages/messaging/package.json packages/messaging/
COPY apps/dispatcher/package.json apps/dispatcher/
COPY apps/simulator/package.json apps/simulator/
COPY packages/segments/package.json packages/segments/
COPY packages/journeys/package.json packages/journeys/
COPY apps/journeys/package.json apps/journeys/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod --ignore-scripts

# Back office: static build behind nginx, which also proxies /admin to the API.
FROM nginx:1.29-alpine AS web
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
USER node
