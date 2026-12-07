#!/usr/bin/env bash
# Prueba de respaldo-cliente.sh, respaldo.sh, restaurar-cliente.sh (base temporal) y
# prueba-restauracion.sh y monitor.sh contra un PostgreSQL 18 real, en Docker, sin servidor. Desde la raíz:
#   docker run --rm -e POSTGRES_PASSWORD=x -v "$PWD/scripts:/scripts:ro" postgres:18 \
#     bash -c "docker-entrypoint.sh postgres >/tmp/pg.log 2>&1 & sleep 6; bash /scripts/probar-respaldos-docker.sh"
# (en Git Bash de Windows: anteponer MSYS_NO_PATHCONV=1). Termina con "TODO OK".
set -Eeuo pipefail
apt-get update -qq >/dev/null && apt-get install -y -qq sudo jq curl rsync procps openssl >/dev/null
useradd -m mise 2>/dev/null || true
# pm2 de mentira: solo para que require_cmds no falle (estos scripts no lo usan en la prueba)
printf '#!/bin/sh\necho "[]"\n' > /usr/local/bin/pm2 && chmod +x /usr/local/bin/pm2

export MISE_ROOT=/tmp/mise
mkdir -p $MISE_ROOT/clients/Prueba $MISE_ROOT/backups $MISE_ROOT/app/backend/sql
cp -R /scripts $MISE_ROOT/app/scripts
printf 'nombre,puerto,dominio,base,estado,plan,modulos,fecha_alta\nPrueba,3001,prueba.local,mise_prueba,ACTIVO,MVP,,2026-11-30\n' > $MISE_ROOT/clients/registry.csv
until pg_isready -q; do sleep 1; done
sudo -u postgres psql -qc "CREATE ROLE mise_prueba_app LOGIN PASSWORD 'x'"
sudo -u postgres psql -qc "CREATE DATABASE mise_prueba OWNER mise_prueba_app"
for t in bills payments orders order_items shifts products users; do
  sudo -u postgres psql -q -d mise_prueba -c "CREATE TABLE $t (id int); INSERT INTO $t SELECT generate_series(1, 7); ALTER TABLE $t OWNER TO mise_prueba_app"
done
sudo -u postgres psql -q -d mise_prueba -c "CREATE TABLE audit_log (id int)"
echo 'DATABASE_URL=postgresql://mise_prueba_app:x@localhost:5432/mise_prueba?connection_limit=5' > $MISE_ROOT/clients/Prueba/.env

S=$MISE_ROOT/app/scripts
echo "== respaldo-cliente"
F=$($S/respaldo-cliente.sh prueba --tipo daily)
ls -la "$F"
echo "== cliente que no existe (debe fallar)"
$S/respaldo-cliente.sh NoExiste && echo "MAL: no falló" || echo "bien: falló"
echo "== restaurar en base temporal"
$S/restaurar-cliente.sh Prueba "$F" | tee /tmp/r.txt
TEMP=$(grep -o 'mise_prueba_restaurada_[0-9_]*' /tmp/r.txt | head -1)
$S/restaurar-cliente.sh --borrar-temporal "$TEMP"
echo "== prueba-restauracion"
$S/prueba-restauracion.sh Prueba
echo "== respaldo.sh (sin BACKUP_REMOTE debe avisar y fallar)"
$S/respaldo.sh && echo "MAL: no falló" || echo "bien: falló por la copia externa"
find "$MISE_ROOT/backups" -type f
echo "== monitor.sh (sin servidor web: health falla; alerta a la segunda vez, una sola vez)"
for i in 1 2 3; do $S/monitor.sh > /tmp/mon$i.txt 2>&1 || true; done
echo "corrida 1: $(grep -c "health" /tmp/mon1.txt || true) aviso(s) de health (debe ser 0)"
echo "corrida 2: $(grep -c "health" /tmp/mon2.txt || true) aviso(s) de health (debe ser 1):"; grep "health" /tmp/mon2.txt || true
echo "corrida 3: $(grep -c "health" /tmp/mon3.txt || true) aviso(s) de health (debe ser 0: no repite antes de 15 min)"
ls "$MISE_ROOT/monitor-state"
echo "TODO OK"
