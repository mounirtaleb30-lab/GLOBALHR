#!/usr/bin/env bash
# Restaure une sauvegarde de backup.sh. Exécuté avec un SUPERUTILISATEUR (PGPASSWORD) :
# la RLS étant forcée, seul un rôle qui la contourne peut réinsérer les données de tous les tenants.
# La base cible ne doit pas exister, sauf FORCE=1 (elle est alors SUPPRIMÉE).
#
# Usage : PGPASSWORD='…' ./infra/scripts/restore.sh <fichier.dump> <base_cible> [host] [port] [superuser]
set -euo pipefail

FILE="${1:?fichier de sauvegarde requis}"
TARGET="${2:?base cible requise}"
PG_HOST="${3:-localhost}"; PG_PORT="${4:-5432}"; SUPERUSER="${5:-postgres}"
: "${PGPASSWORD:?Définissez PGPASSWORD (superutilisateur $SUPERUSER)}"
[[ "$TARGET" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "Nom de base invalide : $TARGET" >&2; exit 1; }

if [[ -f "$FILE.sha256" ]]; then
  ( cd "$(dirname "$FILE")" && sha256sum --check --status "$(basename "$FILE").sha256" ) \
    || { echo "Empreinte SHA-256 invalide : sauvegarde altérée." >&2; exit 1; }
  echo "Empreinte SHA-256 vérifiée."
else
  echo "ATTENTION : aucun fichier .sha256, intégrité non vérifiée." >&2
fi

PSQL=(psql --host "$PG_HOST" --port "$PG_PORT" --username "$SUPERUSER" --no-password -v ON_ERROR_STOP=1 -qAt)

if [[ "$("${PSQL[@]}" -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$TARGET'")" == "1" ]]; then
  [[ "${FORCE:-0}" == "1" ]] || { echo "La base '$TARGET' existe. FORCE=1 pour la remplacer." >&2; exit 1; }
  "${PSQL[@]}" -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TARGET' AND pid <> pg_backend_pid()" >/dev/null
  "${PSQL[@]}" -d postgres -c "DROP DATABASE \"$TARGET\""
fi
"${PSQL[@]}" -d postgres -c "CREATE DATABASE \"$TARGET\" OWNER ghr_owner ENCODING 'UTF8' TEMPLATE template0"
"${PSQL[@]}" -d "$TARGET" -c 'ALTER SCHEMA public OWNER TO ghr_owner'

pg_restore --host "$PG_HOST" --port "$PG_PORT" --username "$SUPERUSER" --no-password \
  --dbname "$TARGET" --exit-on-error "$FILE"

"${PSQL[@]}" -d postgres -c "REVOKE ALL ON DATABASE \"$TARGET\" FROM PUBLIC; GRANT CONNECT, TEMPORARY ON DATABASE \"$TARGET\" TO ghr_app, ghr_worker; GRANT CONNECT ON DATABASE \"$TARGET\" TO ghr_backup"
echo "Restauration terminée : $("${PSQL[@]}" -d "$TARGET" -c "SELECT (SELECT count(*) FROM platform.tenants) || ' tenants, dernière migration : ' || (SELECT max(migration_name) FROM public._prisma_migrations)")"
