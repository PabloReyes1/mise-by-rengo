#!/usr/bin/env bash
# Prueba de los scripts de operación en un "VPS" de staging simulado (Docs/13): Ubuntu 24.04 con
# systemd, Node 24, pnpm, pm2, PostgreSQL 18, Caddy y cron, en Docker. Desde la raíz del repo:
#   scripts/probar-staging-docker.sh              construye, prueba todo y borra el contenedor
#   scripts/probar-staging-docker.sh --mantener   lo deja corriendo (https://localhost:8443 → Caddy)
#   scripts/probar-staging-docker.sh --sin-build  usa la imagen ya construida
# Usa el último commit del repositorio con scripts/ y templates/{caddy,pm2} del árbol de trabajo
# (ver scripts/staging/escenario.sh). No toca la base de pruebas del equipo ni el puerto 3000.
# Variables: MISE_STAGING_NAME (mise-staging), MISE_STAGING_PORT (8443).
set -Eeuo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash en Windows: no convertir las rutas Linux de docker

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
NAME="${MISE_STAGING_NAME:-mise-staging}"
PORT="${MISE_STAGING_PORT:-8443}"
IMAGE="mise-staging:latest"
MANTENER=0
BUILD=1
for a in "$@"; do
  case "$a" in
    --mantener)  MANTENER=1 ;;
    --sin-build) BUILD=0 ;;
    -h|--help)   sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)           echo "Opción desconocida: $a" >&2; exit 2 ;;
  esac
done

# Ruta del repo para docker: en Git Bash, la de Windows (C:/...)
REPO_MOUNT="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
PNPM_VERSION="$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$ROOT/package.json")"

if [[ $BUILD -eq 1 ]]; then
  echo "== Construyendo $IMAGE (pnpm $PNPM_VERSION)"
  docker build -q --build-arg "PNPM_VERSION=$PNPM_VERSION" -t "$IMAGE" "$REPO_MOUNT/scripts/staging" >/dev/null
fi

docker rm -f "$NAME" >/dev/null 2>&1 || true
limpiar() {
  if [[ $MANTENER -eq 1 ]]; then
    echo "== $NAME sigue corriendo: docker exec -it $NAME bash   (borrar: docker rm -f $NAME)"
  else
    docker rm -f "$NAME" >/dev/null 2>&1 || true
  fi
}
trap limpiar EXIT

echo "== Levantando el VPS $NAME"
docker run -d --name "$NAME" --hostname "$NAME" \
  --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
  --tmpfs /run --tmpfs /run/lock \
  -v "$REPO_MOUNT:/repo:ro" -p "127.0.0.1:$PORT:443" \
  "$IMAGE" >/dev/null
for _ in $(seq 1 30); do
  estado="$(docker exec "$NAME" systemctl is-system-running 2>/dev/null || true)"
  [[ "$estado" == running || "$estado" == degraded ]] && break
  sleep 2
done
echo "== systemd: ${estado:-sin respuesta}"

docker exec "$NAME" bash /repo/scripts/staging/escenario.sh
