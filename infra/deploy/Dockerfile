# syntax=docker/dockerfile:1.7
# =============================================================================
# GLOBAL HR PLATFORM — image d'hébergement de l'API et du worker (Northflank, Koyeb, VPS…).
# Mêmes commandes que sur le poste : installation du monorepo, compilation de l'application
# visée, démarrage par infra/deploy/start.mjs (certificat Aiven fourni par variable).
#   Cible « api »    : docker build -f infra/deploy/Dockerfile --target api .
#   Cible « worker » : docker build -f infra/deploy/Dockerfile --target worker .
# Le site web n'est pas construit ici : il est hébergé par Vercel.
# =============================================================================
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION=12.16.1
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} --allow-scripts=pnpm \
  && apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile

# --- API (port HTTP 10000) ------------------------------------------------------
FROM base AS api
RUN pnpm turbo run build --filter=@ghr/api
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=10000
USER node
EXPOSE 10000
CMD ["node", "infra/deploy/start.mjs", "api"]

# --- Worker (aucun port) -------------------------------------------------------
FROM base AS worker
RUN pnpm turbo run build --filter=@ghr/worker
ENV NODE_ENV=production
USER node
CMD ["node", "infra/deploy/start.mjs", "worker"]
