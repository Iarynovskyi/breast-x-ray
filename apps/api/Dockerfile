# MediScan API (NestJS). Контекст збірки — корінь репозиторію:
#   docker build -f apps/api/Dockerfile -t mediscan-api .
# Сервер на :3000. Міграції — не тут, а в одноразовому сервісі migrate (node dist/cli/db.js setup, docker-compose.yml):
# api працює під роллю mediscan_app без прав власника.

# Платформи (macOS / Apple Silicon — linux/arm64): компіляція TypeScript і `prisma generate` дають платформонезалежний
# результат, тож ідуть на платформі збірки ($BUILDPLATFORM, без емуляції). Під цільову платформу — лише
# production-залежності (нативні: @node-rs/argon2, рушій міграцій Prisma) і runtime.
FROM node:26.13.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g pnpm@12.17.0 && npm cache clean --force
WORKDIR /repo

FROM --platform=$BUILDPLATFORM node:26.13.0-bookworm-slim AS base-build
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g pnpm@12.17.0 && npm cache clean --force
WORKDIR /repo

# ---------------------------------------------------------------- залежності (кешується, поки не змінився lockfile)
FROM base-build AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/prisma7.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN pnpm install --frozen-lockfile --filter @mediscan/api...

# ---------------------------------------------------------------- збірка
FROM deps AS build
COPY apps/api apps/api
RUN pnpm --filter @mediscan/api exec prisma generate && pnpm --filter @mediscan/api build

# ---------------------------------------------------------------- лише production-залежності
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/prisma7.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
# postinstall (prisma generate) тут не потрібен: згенерований клієнт уже скомпільовано в dist (етап build); під
# емуляцією arm64 (QEMU) він ще й падає на валідації схеми. `prisma version` завантажує рушій міграцій для цільової
# платформи (його використовує сервіс migrate: prisma migrate deploy).
RUN pnpm install --frozen-lockfile --prod --filter @mediscan/api... --ignore-scripts \
    && cd apps/api && pnpm exec prisma version

# ---------------------------------------------------------------- runtime
FROM node:26.13.0-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./apps/api/dist
COPY --chown=node:node apps/api/package.json apps/api/prisma7.config.ts ./apps/api/
COPY --chown=node:node apps/api/prisma ./apps/api/prisma
WORKDIR /repo/apps/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
