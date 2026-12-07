#!/usr/bin/env bash
# Despliegue de una versión nueva para todos los clientes (Docs/13 §4).
#
# Uso:
#   sudo scripts/desplegar.sh [<rama-o-etiqueta>]   por defecto la rama actual de /opt/mise/app
#   sudo scripts/desplegar.sh --rollback            vuelve al dist anterior (el esquema nuevo es compatible)
#
# Orden:
#   1. git pull / checkout de la versión en app/          (si falla: abortar)
#   2. verificar-migracion.sh entre la versión anterior y la nueva   (si no es aditiva: abortar)
#   3. pnpm install en un worktree aparte (build/<versión>): lo que corre no se toca
#   4. pg_dump de CADA base en backups/<Cliente>/predeploy/          (si falla: abortar)
#   5. prisma migrate deploy en CADA base                            (si falla: detener)
#   6. vistas semantic (CREATE OR REPLACE) en CADA base              (si falla: detener)
#   7. pnpm build una vez (shared, Prisma, backend, frontend)        (si falla: abortar, dist intacto)
#   8. pnpm install en app/ y cambio de dist (el anterior queda en dist.prev)
#   9. pm2 restart all
#  10. /api/health de cada cliente; aviso por Telegram
#  11. registro en /opt/mise/deploys.log
# Ventana recomendada: 04:00–10:00 hora de Guatemala.

set -Eeuo pipefail
TAG=DESPLEGAR
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"
SCRIPTS="$(dirname "$(readlink -f "$0")")"

usage() { sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

ROLLBACK=0
TARGET=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --rollback) ROLLBACK=1; shift ;;
    -h|--help)  usage 0 ;;
    -*)         die "Opción desconocida: $1" ;;
    *)          TARGET="$1"; shift ;;
  esac
done

require_root
require_cmds git pnpm pm2 psql pg_dump pg_restore jq curl flock
load_monitor_env

DEPLOYS_LOG="$MISE_ROOT/deploys.log"
BUILD_ROOT="$MISE_ROOT/build"
# shared/dist también: el backend importa @mise/shared desde app/shared/dist (enlace del workspace)
DISTS=(shared/dist backend/dist frontend/dist)
OPERADOR="${SUDO_USER:-root}"

# Un despliegue a la vez
exec 9>"$MISE_ROOT/.desplegar.lock"
flock -n 9 || die "Ya hay un despliegue en curso."

git_app() { as_service git -C "$APP_DIR" "$@"; }

check_all() {
  local nombre dominio malos=()
  while read -r nombre _ dominio _; do
    wait_healthy "$dominio" 60 || malos+=("$nombre")
  done < <(clients)
  printf '%s\n' "${malos[@]}"
}

restart_all() { as_service pm2 restart all >/dev/null; }

# --- Rollback -------------------------------------------------------------------
if [[ $ROLLBACK -eq 1 ]]; then
  for d in "${DISTS[@]}"; do
    [[ -d "$APP_DIR/$d.prev" ]] || die "No existe $APP_DIR/$d.prev: no hay a qué volver."
  done
  log "Volviendo al dist anterior."
  for d in "${DISTS[@]}"; do
    as_service mv "$APP_DIR/$d" "$APP_DIR/$d.rollback"
    as_service mv "$APP_DIR/$d.prev" "$APP_DIR/$d"
    as_service mv "$APP_DIR/$d.rollback" "$APP_DIR/$d.prev"
  done
  restart_all
  mapfile -t MALOS < <(check_all)
  printf '%s\tROLLBACK\t%s\t%s\n' "$(date -Iseconds)" "$(git_app describe --tags --always)" "$OPERADOR" >> "$DEPLOYS_LOG"
  if [[ ${#MALOS[@]} -gt 0 && -n "${MALOS[0]}" ]]; then
    telegram "🔴 [ROLLBACK] Hecho, pero no responden: ${MALOS[*]}"
    die "No responden: ${MALOS[*]}"
  fi
  telegram "↩️ [ROLLBACK] Se volvió a la versión anterior (lo pidió $OPERADOR)."
  log "Rollback listo. Ojo: app/ sigue con el código nuevo; el siguiente despliegue compila de nuevo."
  exit 0
fi

# --- 1. Código ------------------------------------------------------------------
OLD="$(git_app rev-parse HEAD)"
log "1/11 Trayendo la versión${TARGET:+ $TARGET}."
git_app fetch --tags --prune origin
if [[ -n "$TARGET" ]]; then
  git_app checkout --quiet "$TARGET"
  # Rama: avanzar a lo último; etiqueta: queda fija
  if git_app symbolic-ref -q HEAD >/dev/null; then git_app pull --ff-only --quiet; fi
else
  git_app pull --ff-only --quiet
fi
NEW="$(git_app rev-parse HEAD)"
VERSION="$(git_app describe --tags --always "$NEW")"
if [[ "$OLD" == "$NEW" ]]; then
  warn "La versión $VERSION ya era la actual; se compila y reinicia igual."
fi

volver_codigo() { git_app checkout --quiet "$OLD" 2>/dev/null || true; }

# --- 2. Migraciones aditivas ----------------------------------------------------
log "2/11 Revisando que las migraciones nuevas solo agreguen."
if ! REPO="$APP_DIR" "$SCRIPTS/verificar-migracion.sh" "$OLD" "$NEW"; then
  volver_codigo
  telegram "🔴 [DESPLIEGUE] $VERSION abortado: migración no aditiva."
  die "Migración no aditiva: despliegue abortado; app/ volvió a $OLD."
fi

# --- 3. Dependencias en un worktree aparte ----------------------------------------
BUILD="$BUILD_ROOT/$VERSION"
log "3/11 Preparando $BUILD."
# /opt/mise es de root (Docs/13 §1): la carpeta la crea root y se la da a mise
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 755 "$BUILD_ROOT"
git_app worktree remove --force "$BUILD" >/dev/null 2>&1 || true
git_app worktree add --detach --force "$BUILD" "$NEW" >/dev/null
limpiar_build() { git_app worktree remove --force "$BUILD" >/dev/null 2>&1 || true; }
if ! ( cd "$BUILD" && as_service pnpm install --frozen-lockfile ); then
  limpiar_build; volver_codigo
  die "pnpm install falló; nada se tocó."
fi

# --- 4. Respaldo de cada base -----------------------------------------------------
log "4/11 Respaldo pre-despliegue de cada base."
while read -r NOMBRE _; do
  if ! "$SCRIPTS/respaldo-cliente.sh" "$NOMBRE" --tipo predeploy --etiqueta "$VERSION" < /dev/null >/dev/null; then
    limpiar_build; volver_codigo
    telegram "🔴 [DESPLIEGUE] $VERSION abortado: no se pudo respaldar $NOMBRE."
    die "Respaldo de $NOMBRE falló: despliegue abortado antes de migrar."
  fi
done < <(clients)

# --- 5 y 6. Migraciones y vistas en cada base -------------------------------------
log "5/11 Migraciones y 6/11 vistas semantic en cada base."
while read -r NOMBRE _; do
  URL="$(client_env "$NOMBRE" DATABASE_URL)"
  if ! ( cd "$BUILD/backend" && as_service env DATABASE_URL="$URL" pnpm exec prisma migrate deploy ) < /dev/null; then
    telegram "🔴 [DESPLIEGUE] $VERSION detenido: falló la migración de $NOMBRE. Las bases ya migradas siguen con el código anterior (las migraciones solo agregan)."
    die "Migración de $NOMBRE falló. Corrige y vuelve a desplegar; el código que corre no cambió."
  fi
  for sql in "$BUILD"/backend/sql/semantic/*.sql; do
    if ! psql "$(plain_url "$URL")" -X -q -v ON_ERROR_STOP=1 -f "$sql" >/dev/null < /dev/null; then
      telegram "🔴 [DESPLIEGUE] $VERSION detenido: falló $(basename "$sql") en $NOMBRE."
      die "Vista $(basename "$sql") falló en $NOMBRE."
    fi
  done
  log "  $NOMBRE al día."
done < <(clients)

# --- 7. Compilar una vez ------------------------------------------------------------
log "7/11 Compilando (shared, Prisma, backend y frontend)."
if ! ( cd "$BUILD" && as_service pnpm build ); then
  limpiar_build
  telegram "🔴 [DESPLIEGUE] $VERSION: falló la compilación. Bases migradas; sigue corriendo el código anterior."
  die "La compilación falló; el dist que corre no cambió."
fi

# --- 8. Dependencias de app/ y cambio de dist --------------------------------------
log "8/11 Instalando dependencias en app/ y cambiando dist."
( cd "$APP_DIR" && as_service pnpm install --frozen-lockfile )
for d in "${DISTS[@]}"; do
  as_service rm -rf "$APP_DIR/$d.prev"
  [[ -d "$APP_DIR/$d" ]] && as_service mv "$APP_DIR/$d" "$APP_DIR/$d.prev"
  as_service mv "$BUILD/$d" "$APP_DIR/$d"
done
limpiar_build

# --- 9 y 10. Reinicio y verificación -----------------------------------------------
log "9/11 Reiniciando a todos los clientes."
restart_all
log "10/11 Verificando /api/health de cada cliente."
mapfile -t MALOS < <(check_all)

# --- 11. Registro --------------------------------------------------------------------
printf '%s\t%s\t%s\t%s\n' "$(date -Iseconds)" "$VERSION" "$NEW" "$OPERADOR" >> "$DEPLOYS_LOG"
N=$(clients | wc -l)
if [[ ${#MALOS[@]} -gt 0 && -n "${MALOS[0]}" ]]; then
  telegram "🔴 [DESPLIEGUE] $VERSION desplegada, pero no responden: ${MALOS[*]}. Para volver: sudo scripts/desplegar.sh --rollback"
  die "No responden: ${MALOS[*]}. Revisa los logs o vuelve con --rollback."
fi
telegram "✅ [DESPLIEGUE] Versión $VERSION desplegada a $N cliente(s) (por $OPERADOR)."
log "Listo: $VERSION en $N cliente(s)."
