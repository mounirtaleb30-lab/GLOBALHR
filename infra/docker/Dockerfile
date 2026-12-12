# syntax=docker/dockerfile:1.7
# =============================================================================
# GLOBAL HR PLATFORM — image multi-cibles (api, worker, web, migrate, installer, test-edition)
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
RUN pnpm turbo run build --filter=@ghr/api --filter=@ghr/worker --filter=@ghr/web --filter=@ghr/installer
# Paquets autonomes de production (dépendances workspace incluses)
RUN pnpm deploy --filter=@ghr/api --prod --legacy /out/api \
 && pnpm deploy --filter=@ghr/worker --prod --legacy /out/worker \
 && pnpm deploy --filter=@ghr/database --legacy /out/migrate \
 && pnpm deploy --filter=@ghr/installer --prod --legacy /out/installer

# --- Base d'exécution : Node seul (ni npm, ni npx, ni corepack — ADR-080) ------
# Les images d'exécution n'installent rien : retirer npm supprime ses dépendances embarquées
# (vulnérabilités signalées par Trivy) et réduit la surface d'attaque.
FROM node:${NODE_VERSION}-slim AS runtime
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# --- API --------------------------------------------------------------------
FROM runtime AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 4000
# 9464 : métriques Prometheus (réseau interne seulement, ADR-080)
EXPOSE 9464
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Télémétrie chargée avant l'application (inactive sauf OTEL_ENABLED=true)
CMD ["node", "--enable-source-maps", "--import", "./dist/telemetry.js", "dist/main.js"]

# --- Worker -----------------------------------------------------------------
FROM runtime AS worker
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/worker ./
USER node
EXPOSE 9464
CMD ["node", "--enable-source-maps", "--import", "./dist/telemetry.js", "dist/main.js"]

# --- Migrations + référentiels (tâche ponctuelle, rôle ghr_owner) -------------
FROM runtime AS migrate
WORKDIR /app
COPY --from=build --chown=node:node /out/migrate ./
USER node
# Schéma, puis permissions / rôles système / référentiels (sans données de démonstration)
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node --import tsx ./seeds/seed.ts --no-demo --if-changed"]

# --- Web (Next.js standalone) ----------------------------------------------
FROM runtime AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# --- Édition de test Cloudflare (ADR-088) ---------------------------------------
# Site + API + traitements + Redis interne dans UN conteneur (infra/cloudflare/start.sh) ;
# le site relaie /api vers l'API locale (API_INTERNAL_URL par défaut : http://localhost:4000).
FROM runtime AS test-edition
RUN apt-get update && apt-get install -y --no-install-recommends redis-server \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./api
COPY --from=build --chown=node:node /out/worker ./worker
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./web
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./web/apps/web/.next/static
COPY --chown=node:node infra/cloudflare/start.sh ./start.sh
USER node
EXPOSE 3000
CMD ["bash", "/app/start.sh"]

# --- Assistant d'installation (ADR-081) ----------------------------------------
# Pilote Docker de l'hôte par /var/run/docker.sock (monté par install.sh / install.ps1) :
# client Docker + Compose officiels, openssl pour le certificat HTTPS éphémère.
FROM docker:29-cli AS docker-cli

FROM node:${NODE_VERSION}-alpine AS installer
ARG GHR_VERSION=0.0.0
ARG GHR_REGISTRY=local
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
  && apk add --no-cache openssl ca-certificates
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
ENV NODE_ENV=production GHR_VERSION=${GHR_VERSION} GHR_REGISTRY=${GHR_REGISTRY} GHR_STATE_DIR=/state
WORKDIR /app
COPY --from=build /out/installer ./
# Racine : le socket Docker de l'hôte n'est accessible qu'à root (ou au groupe docker de l'hôte)
VOLUME /state
EXPOSE 8443
ENTRYPOINT ["node", "--enable-source-maps", "dist/main.js"]
CMD ["--mode", "prod", "--tls"]
