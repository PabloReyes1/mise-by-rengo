#!/usr/bin/env bash
# Monitoreo de la plataforma (Docs/13 §6). Cron cada minuto:
#   * * * * * root /opt/mise/app/scripts/monitor.sh >> /opt/mise/logs/monitor.log 2>&1
#
# Lee /opt/mise/monitor.env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID y, si se quieren cambiar,
# REPEAT_MINUTES (15), MEM_PROCESS_MB (300), RAM_FREE_PCT (15), DISK_USED_PCT (80),
# LOAD_PER_CPU (1.5), PG_CONN_PCT (80), CERT_DAYS (14), BACKUP_DEADLINE_HOUR (6).
#
# Cada alerta tiene una clave <verificación>:<cliente>; su estado vive en /opt/mise/monitor-state/.
# Primera vez: "🔴 [ALERTA] …"; mientras siga, "🔴 [SIGUE] … desde hace N min" cada REPEAT_MINUTES;
# al normalizarse: "✅ [RESUELTO] … duración N min".
# --prueba envía un mensaje de prueba a Telegram y termina.

set -Euo pipefail
TAG=MONITOR
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"

require_root
require_cmds jq curl pm2 psql df openssl
load_monitor_env

if [[ "${1:-}" == "--prueba" ]]; then
  telegram "✅ [MONITOR] Mensaje de prueba desde $(hostname)."
  exit 0
fi

REPEAT_MINUTES="${REPEAT_MINUTES:-15}"
MEM_PROCESS_MB="${MEM_PROCESS_MB:-300}"
RAM_FREE_PCT="${RAM_FREE_PCT:-15}"
DISK_USED_PCT="${DISK_USED_PCT:-80}"
LOAD_PER_CPU="${LOAD_PER_CPU:-1.5}"
PG_CONN_PCT="${PG_CONN_PCT:-80}"
CERT_DAYS="${CERT_DAYS:-14}"
BACKUP_DEADLINE_HOUR="${BACKUP_DEADLINE_HOUR:-6}"

STATE="$MISE_ROOT/monitor-state"
mkdir -p "$STATE"
NOW=$(date +%s)

# --- Estado de las alertas --------------------------------------------------------
# Archivo por clave: "<inicio> <último aviso> <mensaje>"
key_file() { printf '%s/%s' "$STATE" "${1//[^A-Za-z0-9_.-]/_}"; }

# Condición presente: avisa la primera vez y repite cada REPEAT_MINUTES
alert() {
  local key="$1" msg="$2" f since last
  f="$(key_file "alert.$key")"
  if [[ ! -f "$f" ]]; then
    printf '%s %s %s\n' "$NOW" "$NOW" "$msg" > "$f"
    telegram "🔴 [ALERTA] $msg"
    return
  fi
  read -r since last _ < "$f"
  if (( NOW - last >= REPEAT_MINUTES * 60 )); then
    printf '%s %s %s\n' "$since" "$NOW" "$msg" > "$f"
    telegram "🔴 [SIGUE] $msg, desde hace $(( (NOW - since) / 60 )) min"
  fi
}

# Condición ausente: si había alerta, avisa que se resolvió
ok() {
  local key="$1" f since msg
  f="$(key_file "alert.$key")"
  [[ -f "$f" ]] || return 0
  read -r since _ msg < "$f"
  rm -f "$f"
  telegram "✅ [RESUELTO] $msg, duración $(( (NOW - since) / 60 )) min"
}

check() { if [[ "$1" == 1 ]]; then alert "$2" "$3"; else ok "$2"; fi; }

# Contador de fallas seguidas (health: alerta a la segunda)
bump()  { local f; f="$(key_file "count.$1")"; echo $(( $(cat "$f" 2>/dev/null || echo 0) + 1 )) > "$f"; cat "$f"; }
reset() { rm -f "$(key_file "count.$1")"; }

# --- Procesos pm2 -------------------------------------------------------------------
PM2_JSON="$(as_service pm2 jlist 2>/dev/null || echo '[]')"
while read -r NOMBRE _ DOMINIO _; do
  NAME="$(pm2_name "$NOMBRE")"
  P="$(jq -c --arg n "$NAME" '.[] | select(.name == $n)' <<< "$PM2_JSON")"
  [[ -n "$P" ]] || P='{}'
  STATUS="$(jq -r '.pm2_env.status // "ausente"' <<< "$P")"
  check "$([[ "$STATUS" == online ]] && echo 0 || echo 1)" "proceso:$NOMBRE" "$NAME: proceso $STATUS"

  # Reinicios desde la ejecución anterior (un reinicio avisa una vez, no queda "abierto")
  RESTARTS="$(jq -r '.pm2_env.restart_time // 0' <<< "$P")"
  RF="$(key_file "restarts.$NOMBRE")"
  PREV="$(cat "$RF" 2>/dev/null || echo "$RESTARTS")"
  echo "$RESTARTS" > "$RF"
  if (( RESTARTS > PREV )); then
    telegram "🟡 [AVISO] $NAME se reinició $(( RESTARTS - PREV )) vez/veces (total $RESTARTS)."
  fi

  MEM_MB=$(( $(jq -r '.monit.memory // 0' <<< "$P") / 1024 / 1024 ))
  check "$(( MEM_MB > MEM_PROCESS_MB ? 1 : 0 ))" "memoria:$NOMBRE" "$NAME: memoria alta (${MEM_MB} MB > ${MEM_PROCESS_MB} MB)"

  # /api/health a través de Caddy: alerta a la segunda falla seguida
  H="$(health_status "$DOMINIO")"
  if [[ "$H" == ok ]]; then
    reset "health.$NOMBRE"; ok "health:$NOMBRE"; ok "degraded:$NOMBRE"
  elif [[ "$H" == degraded ]]; then
    reset "health.$NOMBRE"; ok "health:$NOMBRE"
    (( $(bump "degraded.$NOMBRE") >= 2 )) && alert "degraded:$NOMBRE" "$NAME: /api/health degraded (la base no responde)"
  else
    (( $(bump "health.$NOMBRE") >= 2 )) && alert "health:$NOMBRE" "$NAME: /api/health sin respuesta (2 intentos)"
  fi
  [[ "$H" != degraded ]] && reset "degraded.$NOMBRE"

  # Certificado: una vez por hora basta (Caddy renueva solo)
  CF="$(key_file "cert.$NOMBRE")"
  if [[ ! -f "$CF" ]] || (( NOW - $(stat -c %Y "$CF") >= 3600 )); then
    END="$(echo | openssl s_client -servername "$DOMINIO" -connect "$DOMINIO:443" 2>/dev/null \
      | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
    if [[ -n "$END" ]]; then
      echo $(( ($(date -d "$END" +%s) - NOW) / 86400 )) > "$CF"
    else
      echo "?" > "$CF"
    fi
  fi
  DIAS="$(cat "$CF")"
  if [[ "$DIAS" =~ ^-?[0-9]+$ ]]; then
    check "$(( DIAS < CERT_DAYS ? 1 : 0 ))" "cert:$NOMBRE" "$DOMINIO: el certificado vence en $DIAS días"
  fi

  # Respaldo del día (después de la hora límite)
  if (( 10#$(date +%H) >= BACKUP_DEADLINE_HOUR )); then
    HOY="$(date +%Y%m%d)"
    if compgen -G "$BACKUPS_DIR/$NOMBRE/daily/${NOMBRE}_${HOY}_*.dump" >/dev/null; then
      ok "respaldo:$NOMBRE"
    else
      alert "respaldo:$NOMBRE" "$NOMBRE: no hay respaldo diario de hoy"
    fi
  fi
done < <(clients)

# --- Servidor -----------------------------------------------------------------------
TOTAL=$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)
AVAIL=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
FREE_PCT=$(( AVAIL * 100 / TOTAL ))
check "$(( FREE_PCT < RAM_FREE_PCT ? 1 : 0 ))" "ram" "Servidor: RAM libre ${FREE_PCT} % (< ${RAM_FREE_PCT} %)"

PG_DATA="$(sudo -u postgres psql -X -qAt -c 'SHOW data_directory' 2>/dev/null || echo /var/lib/postgresql)"
for MOUNT in / "$PG_DATA"; do
  USED=$(df --output=pcent "$MOUNT" 2>/dev/null | tail -n 1 | tr -dc '0-9')
  [[ -n "$USED" ]] || continue
  check "$(( USED > DISK_USED_PCT ? 1 : 0 ))" "disco:$MOUNT" "Servidor: disco $MOUNT al ${USED} % (> ${DISK_USED_PCT} %)"
done

# Carga: alerta si pasa el umbral 5 minutos seguidos
CPUS=$(nproc)
LOAD=$(cut -d' ' -f1 /proc/loadavg)
if awk -v l="$LOAD" -v c="$CPUS" -v t="$LOAD_PER_CPU" 'BEGIN { exit !(l / c > t) }'; then
  (( $(bump carga) >= 5 )) && alert "carga" "Servidor: carga $LOAD con $CPUS CPU (> $LOAD_PER_CPU por CPU, 5 min)"
else
  reset carga; ok "carga"
fi

PG_ROW="$(sudo -u postgres psql -X -qAt -c "SELECT count(*), current_setting('max_connections') FROM pg_stat_activity" 2>/dev/null || true)"
if [[ "$PG_ROW" =~ ^([0-9]+)\|([0-9]+)$ ]]; then
  CONN=${BASH_REMATCH[1]}; MAX=${BASH_REMATCH[2]}
  check "$(( CONN * 100 > MAX * PG_CONN_PCT ? 1 : 0 ))" "pgconn" "PostgreSQL: $CONN de $MAX conexiones (> ${PG_CONN_PCT} %)"
else
  alert "pg" "PostgreSQL no responde a psql"
fi
[[ -n "$PG_ROW" ]] && ok "pg"
exit 0
