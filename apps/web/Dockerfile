# MediScan web: збірка Vite -> nginx зі статикою і проксі /api (HTTPS, якщо є сертифікат). Контекст збірки — корінь репозиторію:
#   docker build -f apps/web/Dockerfile -t mediscan-web .

FROM node:26.13.0-bookworm-slim AS build
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g pnpm@12.17.0 && npm cache clean --force
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @mediscan/web...
COPY apps/web apps/web
RUN pnpm --filter @mediscan/web build

FROM nginx:1.30.6-alpine
# Режим вибирає скрипт на старті: сертифікат у /etc/nginx/tls (том infra/tls) -> HTTPS, інакше HTTP лише для localhost
COPY apps/web/nginx/ /etc/nginx/mediscan/
RUN rm -f /etc/nginx/conf.d/default.conf \
    && sed -i 's/\r$//' /etc/nginx/mediscan/40-mediscan-mode.sh \
    && install -m 0755 /etc/nginx/mediscan/40-mediscan-mode.sh /docker-entrypoint.d/40-mediscan-mode.sh
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8081/healthz > /dev/null || exit 1
