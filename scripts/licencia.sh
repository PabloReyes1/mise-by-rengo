#!/usr/bin/env bash
# Licencia de un cliente: plan, módulos, límites, vencimiento y saldos (Docs/13 §6, Docs/21 §11).
#
# Uso:
#   sudo scripts/licencia.sh <Nombre> [opciones]
#   sudo scripts/licencia.sh <Nombre> --ver
#
# Opciones (se pueden combinar; se aplican en este orden):
#   --plan BASICO|PRO|PRO_FEL   Carga los módulos y límites del plan (templates/seed/plans.json).
#                               Conserva las preguntas de IA compradas.
#   --modulos a,b               Activa módulos (recipes, advancedReports, multiBranch, ai, fel)
#   --quitar-modulos a,b        Apaga módulos
#   --sucursales N              Sucursales del plan (y 15 equipos por sucursal en Pro)
#   --dispositivos N            Equipos activos permitidos en total
#   --sumar-preguntas N         Suma un paquete de preguntas de IA (100 = Q 100) y activa `ai`
#   --facturas N                Bolsón anual de facturas FEL (2000 en PRO_FEL)
#   --inicio-facturas AAAA-MM-DD  Día en que empieza el año del bolsón de facturas
#   --hasta AAAA-MM-DD          Vencimiento (vacío: sin vencimiento)
#   --gracia N                  Días de gracia después de vencer
#   --estado ACTIVA|SUSPENDIDA  Suspender o reactivar el servicio
#   --ver                       Solo muestra la licencia actual
#
# Ejemplo: sudo scripts/licencia.sh LaFonda --plan PRO_FEL --hasta 2027-12-31 --gracia 7

set -Eeuo pipefail
TAG=LICENCIA
# shellcheck source=comun.sh
source "$(dirname "$(readlink -f "$0")")/comun.sh"

usage() { sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

PLAN="" MODULOS="" QUITAR="" SUCURSALES="" DISPOSITIVOS="" PREGUNTAS="" FACTURAS=""
INICIO_FACTURAS="" HASTA="__sin_cambio__" GRACIA="" ESTADO="" VER=0
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --plan)             PLAN="${2:?Falta el valor de --plan}"; shift 2 ;;
    --modulos)          MODULOS="${2:?Falta el valor de --modulos}"; shift 2 ;;
    --quitar-modulos)   QUITAR="${2:?Falta el valor de --quitar-modulos}"; shift 2 ;;
    --sucursales)       SUCURSALES="${2:?Falta el valor de --sucursales}"; shift 2 ;;
    --dispositivos)     DISPOSITIVOS="${2:?Falta el valor de --dispositivos}"; shift 2 ;;
    --sumar-preguntas)  PREGUNTAS="${2:?Falta el valor de --sumar-preguntas}"; shift 2 ;;
    --facturas)         FACTURAS="${2:?Falta el valor de --facturas}"; shift 2 ;;
    --inicio-facturas)  INICIO_FACTURAS="${2:?Falta el valor de --inicio-facturas}"; shift 2 ;;
    --hasta)            HASTA="${2-}"; shift 2 ;;
    --gracia)           GRACIA="${2:?Falta el valor de --gracia}"; shift 2 ;;
    --estado)           ESTADO="${2:?Falta el valor de --estado}"; shift 2 ;;
    --ver)              VER=1; shift ;;
    -h|--help)          usage 0 ;;
    -*)                 die "Opción desconocida: $1" ;;
    *)                  POSITIONAL+=("$1"); shift ;;
  esac
done
[[ ${#POSITIONAL[@]} -eq 1 ]] || usage 1

MODULES_OK='^(recipes|advancedReports|multiBranch|ai|fel)(,(recipes|advancedReports|multiBranch|ai|fel))*$'
NUM='^[0-9]+$'
DATE='^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
[[ -z "$MODULOS" || "$MODULOS" =~ $MODULES_OK ]] || die "Módulos inválidos: '$MODULOS'."
[[ -z "$QUITAR" || "$QUITAR" =~ $MODULES_OK ]] || die "Módulos inválidos: '$QUITAR'."
for v in "$SUCURSALES" "$DISPOSITIVOS" "$PREGUNTAS" "$FACTURAS" "$GRACIA"; do
  [[ -z "$v" || "$v" =~ $NUM ]] || die "'$v' no es un número entero."
done
[[ -z "$INICIO_FACTURAS" || "$INICIO_FACTURAS" =~ $DATE ]] || die "Fecha inválida: '$INICIO_FACTURAS'."
[[ "$HASTA" == "__sin_cambio__" || -z "$HASTA" || "$HASTA" =~ $DATE ]] || die "Fecha inválida: '$HASTA'."
[[ -z "$ESTADO" || "$ESTADO" =~ ^(ACTIVA|SUSPENDIDA)$ ]] || die "Estado inválido: '$ESTADO'."

require_root
require_cmds psql jq

ROW="$(client_row "${POSITIONAL[0]}")"
read -r NOMBRE _ _ BASE _ <<< "$ROW"

db() { psql_admin -d "$BASE" "$@"; }
current() { db -At -c "SELECT row_to_json(l) FROM license l LIMIT 1"; }

CURRENT="$(current)"
[[ -n "$CURRENT" ]] || die "La base $BASE no tiene licencia (¿se corrió el seed?)."
if [[ $VER -eq 1 ]]; then
  jq . <<< "$CURRENT"
  exit 0
fi

MODULES="$(jq -c '.modules // {}' <<< "$CURRENT")"
LIMITS="$(jq -c '.limits // {}' <<< "$CURRENT")"
NEW_PLAN="$(jq -r '.plan' <<< "$CURRENT")"

if [[ -n "$PLAN" ]]; then
  PLANS_FILE="$APP_DIR/templates/seed/plans.json"
  [[ -f "$PLANS_FILE" ]] || die "No existe $PLANS_FILE."
  PLAN_JSON="$(jq -c --arg p "$PLAN" '.plans[$p] // empty' "$PLANS_FILE")"
  [[ -n "$PLAN_JSON" ]] || die "No existe el plan '$PLAN'. Planes: $(jq -r '.plans | keys | join(", ")' "$PLANS_FILE")."
  # Las preguntas compradas no se pierden al cambiar de plan
  BOUGHT="$(jq -r '.aiQuestions // 0' <<< "$LIMITS")"
  MODULES="$(jq -c '.modules' <<< "$PLAN_JSON")"
  LIMITS="$(jq -c --argjson q "$BOUGHT" '.limits + {aiQuestions: $q}' <<< "$PLAN_JSON")"
  NEW_PLAN="$PLAN"
fi

to_obj() { jq -cR --argjson v "$2" 'split(",") | map({(.): $v}) | add' <<< "$1"; }
[[ -n "$MODULOS" ]] && MODULES="$(jq -c --argjson add "$(to_obj "$MODULOS" true)" '. + $add' <<< "$MODULES")"
[[ -n "$QUITAR" ]] && MODULES="$(jq -c --argjson off "$(to_obj "$QUITAR" false)" '. + $off' <<< "$MODULES")"

if [[ -n "$SUCURSALES" ]]; then
  LIMITS="$(jq -c --argjson n "$SUCURSALES" '. + {branches: $n, devices: (15 * $n)}' <<< "$LIMITS")"
  (( SUCURSALES > 1 )) && MODULES="$(jq -c '. + {multiBranch: true}' <<< "$MODULES")"
fi
[[ -n "$DISPOSITIVOS" ]] && LIMITS="$(jq -c --argjson n "$DISPOSITIVOS" '. + {devices: $n}' <<< "$LIMITS")"
if [[ -n "$PREGUNTAS" ]]; then
  LIMITS="$(jq -c --argjson n "$PREGUNTAS" '. + {aiQuestions: ((.aiQuestions // 0) + $n)}' <<< "$LIMITS")"
  MODULES="$(jq -c '. + {ai: true}' <<< "$MODULES")"
fi
[[ -n "$FACTURAS" ]] && LIMITS="$(jq -c --argjson n "$FACTURAS" '. + {felInvoicesPerYear: $n}' <<< "$LIMITS")"

SETS=("plan = :'plan'" "modules = :'modules'::jsonb" "limits = :'limits'::jsonb" "updated_by_platform_at = now()")
ARGS=(-v plan="$NEW_PLAN" -v modules="$MODULES" -v limits="$LIMITS")
if [[ "$HASTA" != "__sin_cambio__" ]]; then
  SETS+=("valid_until = NULLIF(:'hasta', '')::date"); ARGS+=(-v hasta="$HASTA")
fi
[[ -n "$GRACIA" ]] && { SETS+=("grace_days = :'gracia'::int"); ARGS+=(-v gracia="$GRACIA"); }
[[ -n "$ESTADO" ]] && { SETS+=("status = :'estado'"); ARGS+=(-v estado="$ESTADO"); }
if [[ -n "$INICIO_FACTURAS" ]]; then
  SETS+=("fel_year_start = :'inicio'::date"); ARGS+=(-v inicio="$INICIO_FACTURAS")
elif [[ "$(jq -r '.fel // false' <<< "$MODULES")" == "true" ]]; then
  # El año del bolsón empieza hoy si nunca se fijó
  SETS+=("fel_year_start = COALESCE(fel_year_start, current_date)")
fi

SQL="UPDATE license SET $(IFS=,; echo "${SETS[*]}");"
db "${ARGS[@]}" <<< "$SQL"

# registry.csv: columnas plan (6) y módulos (7, separados por ;)
if [[ -f "$REGISTRY" ]]; then
  MODS="$(jq -r 'to_entries | map(select(.value == true) | .key) | join(";")' <<< "$MODULES")"
  tmp="$(mktemp)"
  awk -F, -v OFS=, -v n="${NOMBRE,,}" -v p="$NEW_PLAN" -v m="$MODS" \
    'NR > 1 && tolower($1) == n { $6 = p; $7 = m } { print }' "$REGISTRY" > "$tmp"
  cat "$tmp" > "$REGISTRY"
  rm -f "$tmp"
fi

log "Licencia de $NOMBRE actualizada (la app la lee en menos de 30 s):"
jq . <<< "$(current)"
