#!/usr/bin/env bash
# Restauración de un respaldo (Docs/13 §5).
#
# Uso:
#   sudo scripts/restaurar-cliente.sh <Nombre> <archivo.dump>            base temporal para revisar
#   sudo scripts/restaurar-cliente.sh <Nombre> <archivo.dump> --real     reemplaza la base del cliente
#   sudo scripts/restaurar-cliente.sh --borrar-temporal <base>           borra una base temporal
#
# Temporal (por defecto; también --a-base-temporal): crea mise_<nombre>_restaurada_<fecha>, restaura
# ahí y muestra cuántas filas tienen las tablas clave, junto a las de producción.
# Real: pide escribir el nombre del cliente (o --si), detiene el proceso pm2, hace un respaldo de
# seguridad del estado actual, recrea la base, restaura, aplica migraciones y vistas, arranca el
# proceso y espera a que /api/health responda. Los dispositivos con operaciones guardadas después
# del respaldo las reenvían al reconectarse; revisa los conflictos.

# Los respaldos son 640 de mise: root los abre y se los pasa a pg_restore (corre como postgres)
# shellcheck disable=SC2024
set -Eeuo pipefail
TAG=RESTAURAR
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"
SCRIPTS="$(dirname "$(readlink -f "$0")")"

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

REAL=0
SI=0
BORRAR=""
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --real)            REAL=1; shift ;;
    --a-base-temporal) REAL=0; shift ;;
    --si)              SI=1; shift ;;
    --borrar-temporal) BORRAR="${2:?Falta la base}"; shift 2 ;;
    -h|--help)         usage 0 ;;
    -*)                die "Opción desconocida: $1" ;;
    *)                 POSITIONAL+=("$1"); shift ;;
  esac
done

require_root
require_cmds psql pg_restore pm2 jq curl

# Tablas que se cuentan para comparar (las que cambian con la operación)
KEY_TABLES=(bills payments orders order_items shifts products users audit_log)

count_rows() {
  local db="$1" t
  for t in "${KEY_TABLES[@]}"; do
    printf '%s=%s ' "$t" "$(sudo -u postgres psql -X -qAt -d "$db" -c "SELECT count(*) FROM \"$t\"" 2>/dev/null || echo '?')"
  done
}

if [[ -n "$BORRAR" ]]; then
  [[ "$BORRAR" =~ ^mise_[a-z0-9]+_restaurada_[0-9_]+$|^mise_restore_test$ ]] \
    || die "Solo se borran bases temporales (mise_<nombre>_restaurada_<fecha>)."
  psql_admin -c "DROP DATABASE IF EXISTS \"$BORRAR\" WITH (FORCE)"
  log "Base temporal $BORRAR borrada."
  exit 0
fi

[[ ${#POSITIONAL[@]} -eq 2 ]] || usage 1
ROW="$(client_row "${POSITIONAL[0]}")"
read -r NOMBRE _ DOMINIO BASE _ <<< "$ROW"
DUMP="$(readlink -f "${POSITIONAL[1]}")"
[[ -f "$DUMP" ]] || die "No existe el archivo $DUMP."
pg_restore --list "$DUMP" >/dev/null || die "$DUMP no es un respaldo válido (pg_restore --list falló)."

if [[ $REAL -eq 0 ]]; then
  TEMP="mise_${NOMBRE,,}_restaurada_$(stamp)"
  log "Restaurando $DUMP en la base temporal $TEMP."
  psql_admin -c "CREATE DATABASE \"$TEMP\""
  if ! sudo -u postgres pg_restore -d "$TEMP" --no-owner --exit-on-error < "$DUMP"; then
    psql_admin -c "DROP DATABASE IF EXISTS \"$TEMP\" WITH (FORCE)"
    die "pg_restore falló; se borró la base temporal."
  fi
  log "Restaurada: $(count_rows "$TEMP")"
  log "Producción: $(count_rows "$BASE")"
  log "Revísala con: sudo -u postgres psql -d $TEMP"
  log "Al terminar:  sudo $0 --borrar-temporal $TEMP"
  exit 0
fi

# --- Restauración real ----------------------------------------------------------
if [[ $SI -eq 0 ]]; then
  warn "Esto REEMPLAZA la base $BASE de $NOMBRE con $DUMP."
  read -r -p "Escribe el nombre del cliente para continuar: " CONFIRMA
  [[ "${CONFIRMA,,}" == "${NOMBRE,,}" ]] || die "No coincide; no se hizo nada."
fi

URL="$(plain_url "$(client_env "$NOMBRE" DATABASE_URL)")"
APP_ROLE="$(sed -E 's#^postgres(ql)?://([^:]+):.*#\2#' <<< "$URL")"
RO_URL="$(client_env "$NOMBRE" DATABASE_URL_RO 2>/dev/null || true)"
RO_ROLE="$(sed -nE 's#^postgres(ql)?://([^:]+):.*#\2#p' <<< "$RO_URL")"
PM2="$(pm2_name "$NOMBRE")"
load_monitor_env

# Igual que nuevo-cliente.sh: pg_restore (sin --create) no trae los permisos de la base, así que
# se vuelve a quitar CONNECT a PUBLIC (aislamiento entre clientes) y a dárselo al rol de solo lectura
recrear_base() {
  psql_admin -c "DROP DATABASE IF EXISTS \"$BASE\" WITH (FORCE)"
  psql_admin -v db="$BASE" -v role_app="$APP_ROLE" <<'SQL'
CREATE DATABASE :"db" OWNER :"role_app" ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
SQL
  if [[ -n "$RO_ROLE" ]]; then
    psql_admin -c "GRANT CONNECT ON DATABASE \"$BASE\" TO \"$RO_ROLE\""
  fi
}

log "1/6 Deteniendo $PM2."
as_service pm2 stop "$PM2" >/dev/null || warn "El proceso no estaba corriendo."

log "2/6 Respaldo de seguridad del estado actual."
SEGURIDAD="$("$SCRIPTS/respaldo-cliente.sh" "$NOMBRE" --tipo manual --etiqueta antes-de-restaurar)" \
  || { as_service pm2 start "$PM2" >/dev/null; die "No se pudo respaldar el estado actual; no se tocó la base."; }

log "3/6 Recreando la base $BASE."
recrear_base

log "4/6 Restaurando $DUMP."
if ! sudo -u postgres pg_restore -d "$BASE" --exit-on-error < "$DUMP"; then
  warn "pg_restore falló: se vuelve al estado anterior ($SEGURIDAD)."
  recrear_base
  sudo -u postgres pg_restore -d "$BASE" --exit-on-error < "$SEGURIDAD"
  as_service pm2 start "$PM2" >/dev/null
  telegram "🔴 [RESTAURAR] $NOMBRE: falló la restauración de $(basename "$DUMP"); se volvió al estado anterior."
  die "Restauración fallida; la base quedó como estaba."
fi

log "5/6 Migraciones (por si el respaldo es de una versión anterior) y vistas."
( cd "$APP_DIR/backend" && as_service env DATABASE_URL="$(client_env "$NOMBRE" DATABASE_URL)" pnpm exec prisma migrate deploy )
apply_semantic "$URL" || die "No se pudieron aplicar las vistas semantic."

log "6/6 Arrancando $PM2."
as_service pm2 start "$PM2" >/dev/null
if wait_healthy "$DOMINIO" 60; then
  log "Listo: $NOMBRE restaurado desde $(basename "$DUMP"). Respaldo previo: $SEGURIDAD"
  telegram "✅ [RESTAURAR] $NOMBRE restaurado desde $(basename "$DUMP")."
else
  telegram "🔴 [RESTAURAR] $NOMBRE restaurado pero /api/health no responde ok."
  die "Restaurado, pero /api/health no responde ok: revisa los logs del cliente."
fi
