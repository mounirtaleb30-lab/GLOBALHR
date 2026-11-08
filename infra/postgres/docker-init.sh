#!/usr/bin/env bash
# Exécuté UNE fois par l'image officielle postgres à l'initialisation du volume
# (/docker-entrypoint-initdb.d). Crée les rôles et bases avec les mots de passe de .env.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v "owner_pw=$GHR_OWNER_PASSWORD" -v "app_pw=$GHR_APP_PASSWORD" \
  -v "worker_pw=$GHR_WORKER_PASSWORD" -v "backup_pw=$GHR_BACKUP_PASSWORD" -v "platform_pw=$GHR_PLATFORM_PASSWORD" \
  -f /docker-entrypoint-initdb.d/setup-roles.sql.inc
