#!/bin/sh
# =============================================================================
# GLOBAL HR PLATFORM — démarrage de l'assistant d'installation sur un serveur Linux (ADR-081)
#
#   curl -fsSL https://github.com/<propriétaire>/<dépôt>/releases/download/vX.Y.Z/install.sh | sh
#   sh install.sh [--version X.Y.Z] [--registry ghcr.io/<propriétaire>] [--port 8443] [--install-docker]
#
# 1. vérifie Docker (installation officielle sur demande explicite : --install-docker) ;
# 2. se connecte au registre privé des images (jeton de lecture fourni avec la licence) ;
# 3. lance l'assistant dans un conteneur, EXPOSÉ TEMPORAIREMENT en HTTPS sur le port 8443 :
#    code d'accès à usage unique et empreinte du certificat affichés ici ; l'assistant s'arrête
#    sur « Terminer » ou après 60 min d'inactivité. Son état reste dans le volume
#    ghr_installer_state (relancer ce script pour une mise à jour, une sauvegarde, etc.).
# =============================================================================
set -eu

VERSION="${GHR_VERSION:-__GHR_VERSION__}"
REGISTRY="${GHR_REGISTRY:-__GHR_REGISTRY__}"
PORT=8443
INSTALL_DOCKER=0

while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="$2"; shift 2 ;;
    --registry) REGISTRY="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --install-docker) INSTALL_DOCKER=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Option inconnue : $1" >&2; exit 2 ;;
  esac
done

case "$VERSION" in __*) echo "Précisez la version : --version X.Y.Z" >&2; exit 2 ;; esac
case "$REGISTRY" in __*) echo "Précisez le registre : --registry ghcr.io/<propriétaire>" >&2; exit 2 ;; esac
case "$PORT" in *[!0-9]*|'') echo "Port invalide : $PORT" >&2; exit 2 ;; esac

SUDO=''
if [ "$(id -u)" -ne 0 ]; then
  if docker info >/dev/null 2>&1; then SUDO=''; else SUDO='sudo'; fi
fi

if ! command -v docker >/dev/null 2>&1; then
  if [ "$INSTALL_DOCKER" -eq 1 ]; then
    echo "Installation de Docker (script officiel get.docker.com)…"
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    ${SUDO:-} sh /tmp/get-docker.sh
    rm -f /tmp/get-docker.sh
    ${SUDO:-} systemctl enable --now docker 2>/dev/null || true
  else
    echo "Docker est introuvable. Installez Docker Engine (https://docs.docker.com/engine/install/)" >&2
    echo "ou relancez avec --install-docker." >&2
    exit 1
  fi
fi
if ! $SUDO docker compose version >/dev/null 2>&1; then
  echo "Le module Docker Compose v2 est requis (paquet docker-compose-plugin)." >&2
  exit 1
fi

# Registre `local` : images construites sur la machine (pnpm installer:images)
if [ "$REGISTRY" = local ]; then IMAGE="ghr/installer:$VERSION"; else IMAGE="$REGISTRY/ghr-installer:$VERSION"; fi
host="${REGISTRY%%/*}"
if [ "$REGISTRY" != local ] && ! $SUDO docker pull -q "$IMAGE" >/dev/null 2>&1; then
  echo "Connexion au registre $host (utilisateur et jeton de lecture fournis avec la licence)"
  printf 'Utilisateur : ' >/dev/tty
  read -r user </dev/tty
  printf 'Jeton (masqué) : ' >/dev/tty
  stty -echo </dev/tty 2>/dev/null || true
  read -r token </dev/tty
  stty echo </dev/tty 2>/dev/null || true
  printf '\n' >/dev/tty
  printf '%s' "$token" | $SUDO docker login "$host" -u "$user" --password-stdin
  token=''
  $SUDO docker pull -q "$IMAGE"
fi

ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Assistant exposé temporairement sur le port $PORT (ouvrez-le dans le pare-feu le temps de l'installation)."
echo "Adresse : https://${ip:-<adresse-du-serveur>}:$PORT"

$SUDO docker rm -f ghr-installer >/dev/null 2>&1 || true
exec $SUDO docker run --rm -it --name ghr-installer \
  --read-only --tmpfs /tmp \
  --security-opt no-new-privileges:true \
  -p "$PORT:8443" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v ghr_installer_state:/state \
  "$IMAGE" --mode prod --tls --public-url "https://${ip:-localhost}:$PORT" </dev/tty
