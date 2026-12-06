#!/usr/bin/env bash
# Prueba de restauración mensual (Docs/13 §5). Cron el día 15:
#   30 4 15 * * root /opt/mise/app/scripts/prueba-restauracion.sh >> /opt/mise/logs/respaldo.log 2>&1
#
# Toma el último respaldo diario de un cliente (rotando cada mes), lo restaura en la base temporal
# mise_restore_test, cuenta las filas de las tablas clave y las compara con producción, borra la
# base temporal y avisa el resultado por Telegram (bien o mal: es la prueba de que los respaldos
# sirven). Con <Nombre> prueba ese cliente.

# Los respaldos son 640 de mise: root los abre y se los pasa a pg_restore (corre como postgres)
# shellcheck disable=SC2024
set -Eeuo pipefail
TAG=PRUEBA-RESTAURACION
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"

require_root
require_cmds psql pg_restore
load_monitor_env

mapfile -t NOMBRES < <(clients | awk '{print $1}')
[[ ${#NOMBRES[@]} -gt 0 ]] || die "No hay clientes en $REGISTRY."
if [[ $# -ge 1 ]]; then
  NOMBRE="$(client_row "$1" | awk '{print $1}')"
else
  # Un cliente distinto cada mes
  NOMBRE="${NOMBRES[$(( (10#$(date +%m) + 12 * 10#$(date +%Y)) % ${#NOMBRES[@]} ))]}"
fi
BASE="$(client_row "$NOMBRE" | awk '{print $4}')"
DUMP="$(find "$BACKUPS_DIR/$NOMBRE/daily" -name '*.dump' -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -n 1 | cut -d' ' -f2-)"
[[ -n "$DUMP" ]] || { telegram "🔴 [PRUEBA DE RESTAURACIÓN] $NOMBRE no tiene respaldos diarios."; die "Sin respaldos diarios de $NOMBRE."; }

TEMP="mise_restore_test"
KEY_TABLES=(bills payments orders order_items shifts products users)
cleanup() { psql_admin -c "DROP DATABASE IF EXISTS \"$TEMP\" WITH (FORCE)" >/dev/null 2>&1 || true; }
trap cleanup EXIT

cleanup
psql_admin -c "CREATE DATABASE \"$TEMP\""
INICIO=$(date +%s)
if ! sudo -u postgres pg_restore -d "$TEMP" --no-owner --exit-on-error < "$DUMP" 2>/tmp/mise-restore-test.err; then
  telegram "🔴 [PRUEBA DE RESTAURACIÓN] $NOMBRE: $(basename "$DUMP") no se pudo restaurar: $(head -c 300 /tmp/mise-restore-test.err)"
  die "La restauración de $DUMP falló."
fi
DURACION=$(( $(date +%s) - INICIO ))

# La copia es de las 03:00: producción puede tener más filas, nunca menos (no se borran ventas)
DETALLE=()
MAL=0
for t in "${KEY_TABLES[@]}"; do
  R=$(sudo -u postgres psql -X -qAt -d "$TEMP" -c "SELECT count(*) FROM \"$t\"")
  P=$(sudo -u postgres psql -X -qAt -d "$BASE" -c "SELECT count(*) FROM \"$t\"")
  DETALLE+=("$t $R/$P")
  if (( R > P )) || { (( P > 0 )) && (( R == 0 )) && [[ "$t" != shifts ]]; }; then MAL=1; fi
done

LISTA="$(printf '%s, ' "${DETALLE[@]}")"
RESUMEN="$NOMBRE desde $(basename "$DUMP") en ${DURACION} s. Filas respaldo/producción: ${LISTA%, }"
if [[ $MAL -eq 0 ]]; then
  telegram "✅ [PRUEBA DE RESTAURACIÓN] $RESUMEN"
  log "Bien: $RESUMEN"
else
  telegram "🔴 [PRUEBA DE RESTAURACIÓN] Cifras raras: $RESUMEN"
  die "Cifras raras: $RESUMEN"
fi
