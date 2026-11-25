#!/bin/sh
# =============================================================================
# Sauvegardes automatiques (ADR-080) — service `backup` du docker-compose.
#   1. pg_dump (format custom) avec le rôle ghr_backup (lecture seule, BYPASSRLS) ;
#   2. CHIFFREMENT AES-256 (openssl, clé du secret backup_encryption_key) + empreinte ;
#   3. TEST DE RESTAURATION dans une base temporaire (ghr_restore_check), puis suppression ;
#   4. rotation (BACKUP_RETENTION_DAYS) ; métriques poussées vers Prometheus (Pushgateway) :
#      dernière réussite, taille, résultat du test de restauration (alertes).
# Restauration manuelle : docs/runbooks/README.md#restaurer-une-sauvegarde
# =============================================================================
set -eu
# Un échec de pg_dump dans le tube est détecté (ash)
set -o pipefail

command -v openssl >/dev/null 2>&1 || apk add --no-cache openssl >/dev/null

INTERVAL="${BACKUP_INTERVAL_SECONDS:-86400}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
OUT=/backups
URL="$(cat "$BACKUP_DATABASE_URL_FILE")"
KEY_FILE="$BACKUP_ENCRYPTION_KEY_FILE"

# postgresql://role:motdepasse@hôte:port/base — mot de passe dans PGPASSWORD (jamais en argument) — exemple, ghr-allow-secret
rest="${URL#*://}"
userinfo="${rest%%@*}"
hostpart="${rest#*@}"
DB_USER="${userinfo%%:*}"
# Mots de passe générés en base64url (compose-secrets.mjs) : aucun caractère à décoder
DB_PASS="${userinfo#*:}"
hostport="${hostpart%%/*}"
DB_NAME="${hostpart#*/}"
DB_NAME="${DB_NAME%%\?*}"
DB_HOST="${hostport%%:*}"
DB_PORT="${hostport#*:}"
[ "$DB_PORT" = "$hostport" ] && DB_PORT=5432

push() {
  # Métriques au format texte Prometheus (job ghr_backup)
  printf '%s\n' "$@" | wget -q -O /dev/null --post-file=/dev/stdin \
    "${PUSHGATEWAY_URL}/metrics/job/ghr_backup" 2>/dev/null || true
}

backup_once() {
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  file="$OUT/${DB_NAME}_${stamp}.dump.enc"
  echo "[backup] $stamp : sauvegarde de $DB_NAME ($DB_HOST:$DB_PORT, rôle $DB_USER)"
  if ! PGPASSWORD="$DB_PASS" pg_dump --host "$DB_HOST" --port "$DB_PORT" --username "$DB_USER" \
    --dbname "$DB_NAME" --format=custom --compress=6 --no-password \
    | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$KEY_FILE" -out "$file.part"; then
    rm -f "$file.part"
    return 1
  fi
  mv "$file.part" "$file"
  sha256sum "$file" > "$file.sha256"
  size="$(wc -c < "$file")"

  # Test de restauration : la sauvegarde se déchiffre et se recharge réellement
  restore_ok=0
  export PGPASSWORD
  PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
  psql -h "$DB_HOST" -p "$DB_PORT" -U postgres -d postgres -q -c 'DROP DATABASE IF EXISTS ghr_restore_check' \
    && psql -h "$DB_HOST" -p "$DB_PORT" -U postgres -d postgres -q -c 'CREATE DATABASE ghr_restore_check' \
    && openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEY_FILE" -in "$file" \
      | pg_restore -h "$DB_HOST" -p "$DB_PORT" -U postgres -d ghr_restore_check --no-owner --no-acl --exit-on-error \
    && migrations="$(psql -h "$DB_HOST" -p "$DB_PORT" -U postgres -d ghr_restore_check -tAc 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')" \
    && [ "${migrations:-0}" -gt 0 ] && restore_ok=1
  psql -h "$DB_HOST" -p "$DB_PORT" -U postgres -d postgres -q -c 'DROP DATABASE IF EXISTS ghr_restore_check' || true
  unset PGPASSWORD
  echo "[backup] $(basename "$file") : $size octets, restauration $([ $restore_ok = 1 ] && echo réussie || echo ÉCHOUÉE)"

  find "$OUT" -name "${DB_NAME}_*.dump.enc" -mtime "+$RETENTION" -exec rm -f {} {}.sha256 \; 2>/dev/null || true

  push \
    '# TYPE ghr_backup_last_success_timestamp_seconds gauge' \
    "ghr_backup_last_success_timestamp_seconds $(date +%s)" \
    '# TYPE ghr_backup_size_bytes gauge' \
    "ghr_backup_size_bytes $size" \
    '# TYPE ghr_backup_restore_check_success gauge' \
    "ghr_backup_restore_check_success $restore_ok"
}

mkdir -p "$OUT"

# Commandes ponctuelles (installateur, ADR-081) :
#   --once           une sauvegarde immédiate (+ test de restauration)
#   --list           sauvegardes disponibles : nom<TAB>taille<TAB>date (UTC)
#   --restore NOM    restauration de la sauvegarde NOM dans la base (API et worker ARRÊTÉS)
case "${1:-}" in
  --once)
    backup_once
    exit $?
    ;;
  --list)
    for f in $(ls -1t "$OUT"/*.dump.enc 2>/dev/null); do
      printf '%s\t%s\t%s\n' "$(basename "$f")" "$(wc -c < "$f")" "$(date -u -r "$f" +%Y-%m-%dT%H:%M:%SZ)"
    done
    exit 0
    ;;
  --restore)
    name="$(basename "${2:?nom de la sauvegarde attendu}")"
    file="$OUT/$name"
    [ -f "$file" ] || { echo "Sauvegarde introuvable : $name" >&2; exit 2; }
    (cd "$OUT" && sha256sum -c "$name.sha256") || { echo "Empreinte invalide" >&2; exit 3; }
    PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    export PGPASSWORD
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEY_FILE" -in "$file" \
      | pg_restore -h "$DB_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" --clean --if-exists \
        --exit-on-error
    status=$?
    unset PGPASSWORD
    [ $status -eq 0 ] && echo "[backup] restauration de $name terminée" || echo "[backup] ÉCHEC de la restauration de $name" >&2
    exit $status
    ;;
esac

while true; do
  if ! backup_once; then
    echo "[backup] ÉCHEC de la sauvegarde" >&2
    push '# TYPE ghr_backup_failures_total counter' "ghr_backup_failures_total 1"
  fi
  sleep "$INTERVAL"
done
