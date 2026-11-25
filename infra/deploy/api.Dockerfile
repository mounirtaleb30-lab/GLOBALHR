# syntax=docker/dockerfile:1.7
# =============================================================================
# API seule pour Render (ADR-083) — Render construit la DERNIÈRE étape d'un Dockerfile, sans
# cible : cette variante ne construit que l'API (pas le web, hébergé par Vercel), plus légère
# pour les constructions du plan gratuit. Même base d'exécution que infra/docker/Dockerfile
# (Node sans npm, utilisateur non root).
#   docker build -f infra/render/api.Dockerfile -t ghr/api-render .
# =============================================================================
ARG NODE_VERSION=24
ARG PNPM_VERSION=12.16.1

FROM node:${NODE_VERSION}-slim AS build
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TURBO_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} --allow-scripts=pnpm && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
# API et ses paquets (client Prisma généré par la dépendance `generate`)
RUN pnpm turbo run build --filter=@ghr/api
RUN pnpm deploy --filter=@ghr/api --prod --legacy /out/api

FROM node:${NODE_VERSION}-slim AS api
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
# Render fournit le port dans PORT (10000 par défaut) ; l'API lit API_PORT (fixé à 10000)
EXPOSE 10000
# Plan gratuit : 512 Mo de mémoire — tas JavaScript borné pour rester en dessous
CMD ["node", "--enable-source-maps", "--max-old-space-size=320", "dist/main.js"]
