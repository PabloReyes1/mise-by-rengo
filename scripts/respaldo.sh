#!/usr/bin/env bash
# Respaldo diario de todos los clientes (Docs/13 §5). Cron 03:00 (hora del servidor):
#   0 3 * * * root /opt/mise/app/scripts/respaldo.sh >> /opt/mise/logs/respaldo.log 2>&1
#
# Por cada cliente de registry.csv (menos los dados de baja):
#   - diario en backups/<Cliente>/daily/ (14 días)
#   - el domingo, copia en weekly/ (8 semanas); el día 1, copia en monthly/ (12 meses)
#   - pre-despliegue: deja los últimos 5
# Después copia backups/ al respaldo externo (BACKUP_REMOTE en monitor.env, ej.
# u123456@u123456.your-storagebox.de:mise/backups/) con rsync por SSH (puerto 23 en Storage Box).
# Si algo falla avisa por Telegram y sale con error; si todo sale bien no avisa (no es spam).

set -Eeuo pipefail
TAG=RESPALDO
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"
SCRIPTS="$(dirname "$(readlink -f "$0")")"

require_root
require_cmds pg_dump pg_restore find rsync
load_monitor_env

KEEP_DAILY_DAYS=14
KEEP_WEEKLY_DAYS=56
KEEP_MONTHLY_DAYS=366
KEEP_PREDEPLOY=5

FALLAS=()
DIA_SEMANA=$(date +%u) # 7 = domingo
DIA_MES=$(date +%d)

while read -r NOMBRE _; do
  if ! FILE=$("$SCRIPTS/respaldo-cliente.sh" "$NOMBRE" --tipo daily < /dev/null); then
    FALLAS+=("$NOMBRE: respaldo diario")
    continue
  fi
  BASE_DIR="$BACKUPS_DIR/$NOMBRE"
  if [[ "$DIA_SEMANA" == 7 ]]; then
    mkdir -p "$BASE_DIR/weekly" && cp -p "$FILE" "$BASE_DIR/weekly/"
  fi
  if [[ "$DIA_MES" == 01 ]]; then
    mkdir -p "$BASE_DIR/monthly" && cp -p "$FILE" "$BASE_DIR/monthly/"
  fi
  # Retención
  find "$BASE_DIR/daily" -name '*.dump' -mtime +"$KEEP_DAILY_DAYS" -delete
  [[ -d "$BASE_DIR/weekly" ]] && find "$BASE_DIR/weekly" -name '*.dump' -mtime +"$KEEP_WEEKLY_DAYS" -delete
  [[ -d "$BASE_DIR/monthly" ]] && find "$BASE_DIR/monthly" -name '*.dump' -mtime +"$KEEP_MONTHLY_DAYS" -delete
  if [[ -d "$BASE_DIR/predeploy" ]]; then
    find "$BASE_DIR/predeploy" -name '*.dump' -printf '%T@ %p\n' | sort -rn | tail -n +$((KEEP_PREDEPLOY + 1)) \
      | cut -d' ' -f2- | xargs -r rm -f
  fi
done < <(clients)

# Copia externa: el mismo árbol, borrando allá lo que la retención borró aquí
if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  if ! rsync -a --delete -e "ssh -p ${BACKUP_REMOTE_PORT:-23} -o BatchMode=yes" \
      "$BACKUPS_DIR/" "$BACKUP_REMOTE"; then
    FALLAS+=("copia externa a $BACKUP_REMOTE")
  fi
else
  FALLAS+=("copia externa: falta BACKUP_REMOTE en $MONITOR_ENV")
fi

if [[ ${#FALLAS[@]} -gt 0 ]]; then
  telegram "🔴 [RESPALDO] Falló: $(IFS='; '; echo "${FALLAS[*]}")"
  die "Fallas: ${FALLAS[*]}"
fi
log "Respaldo diario completo."
