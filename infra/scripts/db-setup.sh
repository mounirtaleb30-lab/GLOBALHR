#!/usr/bin/env bash
# Initialise PostgreSQL (rôles ghr_owner / ghr_app / ghr_worker, bases ghr_dev / ghr_test / ghr_shadow)
# et crée .env avec des secrets aléatoires s'il n'existe pas (sinon : ajoute les variables manquantes).
# Le mot de passe superutilisateur est lu depuis PGPASSWORD (jamais écrit sur disque).
#
# Usage : PGPASSWORD='<mot de passe postgres>' ./infra/scripts/db-setup.sh [host] [port] [superuser]
set -euo pipefail

PG_HOST="${1:-localhost}"
PG_PORT="${2:-5432}"
SUPERUSER="${3:-postgres}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="$ROOT/.env"
ENV_EXAMPLE="$ROOT/.env.example"

: "${PGPASSWORD:?Définissez PGPASSWORD (mot de passe du superutilisateur $SUPERUSER)}"

rand() { LC_ALL=C tr -dc 'A-HJ-NP-Za-km-z2-9' </dev/urandom | head -c 32 || true; }
# Valeur du .env, sinon du coffre local chiffré (ADR-080) ; jamais affichée
get_env() { local v=""; [[ -f "$ENV_FILE" ]] && v=$(grep -E "^\s*$1\s*=" "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '[:space:]'); if [[ -z "$v" && -f "$ROOT/.secrets/vault.json" ]]; then v=$(node "$ROOT/infra/scripts/secrets.mjs" get "$1" 2>/dev/null || true); fi; printf '%s' "$v"; }

OWNER_PW="$(get_env GHR_OWNER_PASSWORD)"; OWNER_PW="${OWNER_PW:-$(rand)}"
APP_PW="$(get_env GHR_APP_PASSWORD)";     APP_PW="${APP_PW:-$(rand)}"
WORKER_PW="$(get_env GHR_WORKER_PASSWORD)"; WORKER_PW="${WORKER_PW:-$(rand)}"
BACKUP_PW="$(get_env GHR_BACKUP_PASSWORD)"; BACKUP_PW="${BACKUP_PW:-$(rand)}"
PLATFORM_PW="$(get_env GHR_PLATFORM_PASSWORD)"; PLATFORM_PW="${PLATFORM_PW:-$(rand)}"

expand() {
  sed -e "s/__GHR_OWNER_PASSWORD__/$OWNER_PW/g" \
      -e "s/__GHR_APP_PASSWORD__/$APP_PW/g" \
      -e "s/__GHR_WORKER_PASSWORD__/$WORKER_PW/g" \
      -e "s/__GHR_BACKUP_PASSWORD__/$BACKUP_PW/g" \
      -e "s/__GHR_PLATFORM_PASSWORD__/$PLATFORM_PW/g" \
      -e "s/__PG_HOST__/$PG_HOST/g" \
      -e "s/__PG_PORT__/$PG_PORT/g"
}

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Création de .env à partir de .env.example (secrets aléatoires)…"
  expand < "$ENV_EXAMPLE" > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
else
  while IFS= read -r line; do
    if [[ "$line" =~ ^[[:space:]]*([A-Z0-9_]+)[[:space:]]*= ]]; then
      key="${BASH_REMATCH[1]}"
      if ! grep -qE "^\s*${key}\s*=" "$ENV_FILE"; then
        printf '%s\n' "$line" | expand >> "$ENV_FILE"
        echo ".env complété : $key"
      fi
    fi
  done < "$ENV_EXAMPLE"
fi

psql -h "$PG_HOST" -p "$PG_PORT" -U "$SUPERUSER" -d postgres -q \
  -v "owner_pw=$OWNER_PW" -v "app_pw=$APP_PW" -v "worker_pw=$WORKER_PW" -v "backup_pw=$BACKUP_PW" -v "platform_pw=$PLATFORM_PW" \
  -f "$ROOT/infra/postgres/setup-roles.sql"

node "$ROOT/infra/scripts/generate-secrets.mjs" "$ENV_FILE"

echo "PostgreSQL initialisé. Étape suivante : pnpm db:migrate && pnpm db:seed"
