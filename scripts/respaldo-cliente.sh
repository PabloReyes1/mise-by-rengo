#!/usr/bin/env bash
# Respaldo de la base de un cliente (Docs/13 §3 y §5).
#
# Uso:
#   sudo scripts/respaldo-cliente.sh <Nombre> [--tipo daily|predeploy|manual] [--etiqueta <texto>]
#
# Hace pg_dump -Fc a backups/<Nombre>/<tipo>/<Nombre>_<fecha>[_<etiqueta>].dump, lo verifica con
# pg_restore --list y anota tamaño y duración en backups/respaldos.log. Imprime la ruta del archivo.
# Sale con error si el respaldo o la verificación fallan (el archivo malo se borra).

set -Eeuo pipefail
TAG=RESPALDO
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"

usage() { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

TIPO="manual"
ETIQUETA=""
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --tipo)     TIPO="${2:?Falta el valor de --tipo}"; shift 2 ;;
    --etiqueta) ETIQUETA="${2:?Falta el valor de --etiqueta}"; shift 2 ;;
    -h|--help)  usage 0 ;;
    -*)         die "Opción desconocida: $1" ;;
    *)          POSITIONAL+=("$1"); shift ;;
  esac
done
[[ ${#POSITIONAL[@]} -eq 1 ]] || usage 1
[[ "$TIPO" =~ ^(daily|predeploy|manual)$ ]] || die "Tipo inválido '$TIPO'."
[[ -z "$ETIQUETA" || "$ETIQUETA" =~ ^[A-Za-z0-9._-]+$ ]] || die "Etiqueta inválida: solo letras, números, punto, guion."

require_root
require_cmds pg_dump pg_restore stat

ROW="$(client_row "${POSITIONAL[0]}")"
read -r NOMBRE _ _ BASE _ <<< "$ROW"
DIR="$BACKUPS_DIR/$NOMBRE/$TIPO"
mkdir -p "$DIR"
FILE="$DIR/${NOMBRE}_$(stamp)${ETIQUETA:+_$ETIQUETA}.dump"

INICIO=$(date +%s)
# root escribe el archivo; postgres solo lee la base
# shellcheck disable=SC2024
if ! sudo -u postgres pg_dump -Fc "$BASE" > "$FILE"; then
  rm -f "$FILE"
  die "pg_dump de $BASE falló."
fi
if ! pg_restore --list "$FILE" >/dev/null; then
  rm -f "$FILE"
  die "El respaldo de $BASE no se pudo leer con pg_restore --list."
fi
DURACION=$(( $(date +%s) - INICIO ))
TAMANO=$(stat -c %s "$FILE")
chown -R "$SERVICE_USER:$SERVICE_USER" "$BACKUPS_DIR/$NOMBRE"
chmod 640 "$FILE"
printf '%s\t%s\t%s\t%s bytes\t%s s\t%s\n' "$(date -Iseconds)" "$NOMBRE" "$TIPO" "$TAMANO" "$DURACION" "$FILE" \
  >> "$BACKUPS_DIR/respaldos.log"
log "$NOMBRE: $(numfmt --to=iec "$TAMANO") en ${DURACION} s → $FILE" >&2
printf '%s\n' "$FILE"
