# syntax=docker/dockerfile:1.7
# =============================================================================
# GLOBAL HR PLATFORM — image multi-cibles (api, worker, web, migrate)
# Construction depuis la racine du dépôt :
#   docker build -f infra/docker/Dockerfile --target api -t ghr/api .
# Les images d'exécution tournent avec l'utilisateur non-root `node`.
# =============================================================================
ARG NODE_VERSION=24
ARG PNPM_VERSION=12.16.1

FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} --allow-scripts=pnpm && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

# --- Dépendances + build de tout le monorepo -------------------------------
FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@ghr/api --filter=@ghr/worker --filter=@ghr/web
# Paquets autonomes de production (dépendances workspace incluses)
RUN pnpm deploy --filter=@ghr/api --prod --legacy /out/api \
 && pnpm deploy --filter=@ghr/worker --prod --legacy /out/worker \
 && pnpm deploy --filter=@ghr/database --legacy /out/migrate

# --- API --------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]

# --- Worker -----------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS worker
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/worker ./
USER node
CMD ["node", "--enable-source-maps", "dist/main.js"]

# --- Migrations (tâche ponctuelle : prisma migrate deploy, rôle ghr_owner) ---
FROM node:${NODE_VERSION}-slim AS migrate
WORKDIR /app
COPY --from=build --chown=node:node /out/migrate ./
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# --- Web (Next.js standalone) ----------------------------------------------
FROM node:${NODE_VERSION}-slim AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
