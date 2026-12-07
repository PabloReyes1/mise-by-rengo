#!/usr/bin/env bash
# Revisa que las migraciones nuevas solo agreguen (Docs/13 §3 y §4 paso 2). Rechaza DROP, RENAME,
# ALTER COLUMN ... TYPE y SET NOT NULL sin DEFAULT, porque mientras se despliega el código viejo
# sigue corriendo contra la base ya migrada.
#
# Uso:
#   scripts/verificar-migracion.sh <commit-anterior> [<commit-nuevo>]   (por defecto HEAD)
#   scripts/verificar-migracion.sh --archivos <migration.sql>...
#
# Sale con 0 si todo es aditivo y con 1 si no (dice qué archivo y qué línea).
# Una línea con el comentario "-- verificar-migracion: permitido <motivo>" se acepta: queda la
# decisión escrita en la migración.

set -Euo pipefail
TAG=VERIFICAR-MIGRACION
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }
[[ $# -ge 1 ]] || usage 1

REPO="${REPO:-$APP_DIR}"
HASTA=""
# app/ es de mise y desplegar.sh corre esto como root: sin safe.directory, git se niega
# ("dubious ownership") y el diff saldría vacío
git_repo() { git -c safe.directory="$REPO" -C "$REPO" "$@"; }
if [[ "$1" == "--archivos" ]]; then
  shift
  FILES=("$@")
else
  [[ "$1" == -h || "$1" == --help ]] && usage 0
  DESDE="$1"
  HASTA="${2:-HEAD}"
  # Una referencia mala no puede pasar como "sin migraciones nuevas"
  for ref in "$DESDE" "$HASTA"; do
    git_repo rev-parse -q --verify "$ref^{commit}" >/dev/null || die "No existe el commit '$ref' en $REPO."
  done
  # Rutas del repositorio: el contenido se lee de <commit-nuevo>, no de la copia de trabajo
  mapfile -t FILES < <(git_repo diff --name-only --diff-filter=AM "$DESDE" "$HASTA" -- 'backend/prisma/migrations/*/migration.sql')
  # Una migración ya aplicada no se edita: Prisma la rechaza en las bases de los clientes
  mapfile -t EDITADAS < <(git_repo diff --name-only --diff-filter=MD "$DESDE" "$HASTA" -- 'backend/prisma/migrations/*/migration.sql')
  if [[ ${#EDITADAS[@]} -gt 0 ]]; then
    warn "Migraciones ya publicadas que cambiaron o se borraron: ${EDITADAS[*]}"
    exit 1
  fi
fi

if [[ ${#FILES[@]} -eq 0 ]]; then
  log "No hay migraciones nuevas."
  exit 0
fi

# Patrones prohibidos (sin distinguir mayúsculas), sobre las líneas sin comentarios
PROHIBIDO='(^|[^a-z_])(drop[[:space:]]+(table|column|schema|type|view|index|constraint|default)|rename[[:space:]]+(to|column|constraint)|alter[[:space:]]+column[[:space:]]+[^[:space:]]+[[:space:]]+(set[[:space:]]+data[[:space:]]+)?type)|^[[:space:]]*truncate[[:space:]]'
MAL=0
contenido() {
  if [[ -n "$HASTA" ]]; then git_repo show "$HASTA:$1"; else cat -- "$1"; fi
}
for f in "${FILES[@]}"; do
  [[ -n "$HASTA" || -f "$f" ]] || die "No existe el archivo $f."
  n=0
  while IFS= read -r linea; do
    n=$((n + 1))
    [[ "$linea" == *"verificar-migracion: permitido"* ]] && continue
    codigo="${linea%%--*}"
    codigo="${codigo,,}"
    if [[ "$codigo" =~ $PROHIBIDO ]]; then
      warn "$f:$n no es aditiva: ${linea}"
      MAL=1
    elif [[ "$codigo" =~ set[[:space:]]+not[[:space:]]+null ]]; then
      warn "$f:$n SET NOT NULL sobre una columna existente: ${linea}"
      MAL=1
    elif [[ "$codigo" =~ add[[:space:]]+column ]] && [[ "$codigo" =~ not[[:space:]]+null ]] && [[ ! "$codigo" =~ default ]]; then
      warn "$f:$n columna nueva NOT NULL sin DEFAULT (falla con filas existentes): ${linea}"
      MAL=1
    fi
  done < <(contenido "$f")
done

if [[ $MAL -ne 0 ]]; then
  warn "Hay migraciones no aditivas. Divídelas (agregar ahora, quitar en una versión posterior) o deja la decisión escrita con '-- verificar-migracion: permitido <motivo>'."
  exit 1
fi
log "Migraciones nuevas aditivas: ${#FILES[@]}."
