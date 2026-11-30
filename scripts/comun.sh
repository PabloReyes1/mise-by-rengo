#!/usr/bin/env bash
# Las variables de aquí las usan los scripts que cargan este archivo:
# shellcheck disable=SC2034
#
# Funciones comunes de los scripts de operación (Docs/13). Se cargan con:
#   source "$(dirname "$(readlink -f "$0")")/comun.sh"
# Cada script define TAG (ej. TAG=DESPLEGAR) antes de cargarlo, para sus mensajes.

MISE_ROOT="${MISE_ROOT:-/opt/mise}"
APP_DIR="$MISE_ROOT/app"
CLIENTS_DIR="$MISE_ROOT/clients"
REGISTRY="$CLIENTS_DIR/registry.csv"
BACKUPS_DIR="$MISE_ROOT/backups"
ECOSYSTEM="$MISE_ROOT/ecosystem.config.cjs"
MONITOR_ENV="$MISE_ROOT/monitor.env"
SERVICE_USER="mise"
TAG="${TAG:-MISE}"

log()  { printf '[%s] %s\n' "$TAG" "$*"; }
warn() { printf '[%s] AVISO: %s\n' "$TAG" "$*" >&2; }
die()  { printf '[%s] ERROR: %s\n' "$TAG" "$*" >&2; exit 1; }

require_root() { [[ $EUID -eq 0 ]] || die "Ejecuta el script con sudo."; }

require_cmds() {
  local cmd
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || die "Falta el comando '$cmd' en el servidor (Docs/13 §1)."
  done
}

as_service() { sudo -u "$SERVICE_USER" -H "$@"; }
psql_admin() { sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 "$@"; }

# Configuración de avisos y respaldo externo (TELEGRAM_*, BACKUP_REMOTE, umbrales)
load_monitor_env() {
  if [[ -f "$MONITOR_ENV" ]]; then
    # shellcheck disable=SC1090
    source "$MONITOR_ENV"
  fi
}

# Mensaje por Telegram. Sin token no falla: solo avisa en la consola.
telegram() {
  local text="$1"
  if [[ -z "${TELEGRAM_BOT_TOKEN:-}" || -z "${TELEGRAM_CHAT_ID:-}" ]]; then
    warn "Sin TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID en $MONITOR_ENV: no se envió \"$text\""
    return 0
  fi
  curl -fsS --max-time 10 "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
    --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
    --data-urlencode "text=${text}" >/dev/null \
    || warn "No se pudo enviar el aviso por Telegram."
}

# Clientes de registry.csv (nombre,puerto,dominio,base,estado,plan,modulos,fecha_alta).
# Imprime "nombre puerto dominio base estado" por línea. Sin argumento: todos menos BAJA.
clients() {
  [[ -f "$REGISTRY" ]] || return 0
  tail -n +2 "$REGISTRY" | while IFS=, read -r nombre puerto dominio base estado _; do
    [[ -n "$nombre" ]] || continue
    [[ "$estado" == "BAJA" ]] && continue
    printf '%s %s %s %s %s\n' "$nombre" "$puerto" "$dominio" "$base" "$estado"
  done
}

# Una fila del registro por nombre (sin distinguir mayúsculas) o error.
client_row() {
  local wanted="${1,,}" row
  row="$(clients | awk -v n="$wanted" 'tolower($1) == n')"
  [[ -n "$row" ]] || die "El cliente '$1' no está en $REGISTRY (o está dado de baja)."
  printf '%s\n' "$row"
}

# Valor de una clave del .env de un cliente (ej. DATABASE_URL)
client_env() {
  local nombre="$1" key="$2" file="$CLIENTS_DIR/$1/.env"
  [[ -f "$file" ]] || die "No existe $file."
  grep -E "^${key}=" "$file" | tail -n 1 | cut -d= -f2-
}

pm2_name() { printf 'mise-%s' "${1,,}"; }

# GET /api/health del cliente a través de Caddy; imprime el status ("ok", "degraded") o nada
health_status() {
  local dominio="$1"
  curl -fsS -m 5 "https://${dominio}/api/health" 2>/dev/null | jq -r '.status // empty' 2>/dev/null
}

# Espera hasta `segundos` a que el cliente responda ok
wait_healthy() {
  local dominio="$1" segundos="${2:-60}" i
  for ((i = 0; i < segundos; i += 3)); do
    [[ "$(health_status "$dominio")" == "ok" ]] && return 0
    sleep 3
  done
  return 1
}

# Las vistas del esquema semantic (backend/sql/semantic, CREATE OR REPLACE), con el usuario de la
# app del cliente, para que sigan siendo suyas y el rol de solo lectura las pueda leer.
apply_semantic() {
  local url="$1" sql
  for sql in "$APP_DIR"/backend/sql/semantic/*.sql; do
    psql "$url" -X -q -v ON_ERROR_STOP=1 -f "$sql" >/dev/null || return 1
  done
}

# psql no entiende los parámetros de Prisma (?connection_limit=5): se quitan
plain_url() { printf '%s' "${1%%\?*}"; }

stamp() { date +%Y%m%d_%H%M%S; }
