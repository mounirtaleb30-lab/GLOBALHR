#!/usr/bin/env bash
# Exécuté UNE fois par l'image officielle postgres à l'initialisation du volume
# (/docker-entrypoint-initdb.d). Crée les rôles et bases. Mots de passe lus dans les secrets
# Docker (GHR_*_PASSWORD_FILE, ADR-080), ou à défaut dans les variables GHR_*_PASSWORD.
set -euo pipefail
secret() {
  local file_var="${1}_FILE"
  if [[ -n "${!file_var:-}" ]]; then cat "${!file_var}"; else printf '%s' "${!1}"; fi
}
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v "owner_pw=$(secret GHR_OWNER_PASSWORD)" -v "app_pw=$(secret GHR_APP_PASSWORD)" \
  -v "worker_pw=$(secret GHR_WORKER_PASSWORD)" -v "backup_pw=$(secret GHR_BACKUP_PASSWORD)" \
  -v "platform_pw=$(secret GHR_PLATFORM_PASSWORD)" \
  -f /docker-entrypoint-initdb.d/setup-roles.sql.inc
