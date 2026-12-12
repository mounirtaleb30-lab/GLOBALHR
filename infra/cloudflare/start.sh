#!/usr/bin/env bash
set -euo pipefail
# Édition de test Cloudflare (ADR-088) : Redis interne, API, traitements et site dans un seul
# conteneur. Le premier processus qui s'arrête arrête le conteneur ; le Worker le relance à la
# requête suivante.

redis-server --bind 127.0.0.1 --port 6379 --save '' --appendonly no --dir /tmp --daemonize yes

(cd /app/api && exec node --enable-source-maps --max-old-space-size=1024 dist/main.js) &
(cd /app/worker && exec node --enable-source-maps --max-old-space-size=512 dist/main.js) &
(cd /app/web && HOSTNAME=0.0.0.0 PORT=3000 exec node apps/web/server.js) &

wait -n
echo "Un processus de l'application s'est arrêté : arrêt du conteneur." >&2
exit 1
