#!/usr/bin/env bash
# Sauvegarde PostgreSQL (format custom compressé) + empreinte SHA-256 + rotation.
# Rôle ghr_backup (lecture seule, BYPASSRLS) via BACKUP_DATABASE_URL.
# AVERTISSEMENT : sauvegarde NON chiffrée — à stocker sur un volume chiffré à accès restreint.
# Usage : ./infra/scripts/backup.sh [output_dir] [retention_days]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Valeur du .env, sinon du coffre local chiffré (ADR-080) ; jamais affichée
get_env() { local v=""; [[ -f "$ROOT/.env" ]] && v=$(grep -E "^\s*$1\s*=" "$ROOT/.env" | head -n1 | cut -d= -f2- | tr -d '[:space:]'); if [[ -z "$v" && -f "$ROOT/.secrets/vault.json" ]]; then v=$(node "$ROOT/infra/scripts/secrets.mjs" get "$1" 2>/dev/null || true); fi; printf '%s' "$v"; }

URL="${BACKUP_DATABASE_URL:-$(get_env BACKUP_DATABASE_URL)}"
: "${URL:?BACKUP_DATABASE_URL non défini}"
OUT="${1:-${BACKUP_DIR:-$(get_env BACKUP_DIR)}}"; OUT="${OUT:-backups}"
[[ "$OUT" = /* ]] || OUT="$ROOT/$OUT"
RETENTION="${2:-${BACKUP_RETENTION_DAYS:-$(get_env BACKUP_RETENTION_DAYS)}}"; RETENTION="${RETENTION:-14}"

# Décomposition de l'URL : le mot de passe passe par PGPASSWORD (invisible dans `ps`)
proto_removed="${URL#*://}"
userinfo="${proto_removed%%@*}"
hostpart="${proto_removed#*@}"
DB_USER="${userinfo%%:*}"
export PGPASSWORD="${userinfo#*:}"
hostport="${hostpart%%/*}"
DB_NAME="${hostpart#*/}"; DB_NAME="${DB_NAME%%\?*}"
DB_HOST="${hostport%%:*}"
DB_PORT="${hostport#*:}"; [[ "$DB_PORT" == "$hostport" ]] && DB_PORT=5432

mkdir -p "$OUT"
FILE="$OUT/${DB_NAME}_$(date +%Y%m%d_%H%M%S).dump"
echo "Sauvegarde de '$DB_NAME' sur $DB_HOST:$DB_PORT (rôle $DB_USER)…"
pg_dump --host "$DB_HOST" --port "$DB_PORT" --username "$DB_USER" --dbname "$DB_NAME" \
  --format=custom --compress=6 --file "$FILE" --no-password
unset PGPASSWORD

( cd "$OUT" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256" )
echo "OK : $FILE"
echo "ATTENTION : sauvegarde NON chiffrée — stockage sur volume chiffré obligatoire." >&2

if [[ "$RETENTION" -gt 0 ]]; then
  find "$OUT" -name "${DB_NAME}_*.dump" -mtime "+$RETENTION" -print -exec rm -f {} {}.sha256 \;
fi
