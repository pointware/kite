FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile=false
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN pnpm --filter @site-platform/contracts build && pnpm --filter @site-platform/api build

FROM node:22-alpine
RUN corepack enable
WORKDIR /app
COPY --from=build /app /app
EXPOSE 3000
CMD ["sh", "-c", "pnpm --filter @site-platform/api db:migrate && pnpm --filter @site-platform/api start"]
