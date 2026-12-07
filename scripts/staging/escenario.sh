#!/usr/bin/env bash
# Escenario completo de staging (Docs/13): corre DENTRO del contenedor "VPS" que levanta
# scripts/probar-staging-docker.sh, como root, con el repositorio montado en /repo (solo lectura).
#
#  0. Preparación del servidor (Docs/13 §1): repositorio git local, app/ clonada (HEAD del repo
#     + scripts/ y templates/{caddy,pm2} del árbol de trabajo), pnpm install/build, Caddy con
#     certificados locales (no hay DNS público), pm2 startup, monitor.env.
#  1. Alta de dos clientes reales (con seed) y una alta que falla a medio camino (se revierte).
#  2. Aislamiento entre clientes.
#  3. Respaldos: respaldo-cliente.sh, respaldo.sh (copia externa a una carpeta local),
#     prueba-restauracion.sh y restauración en base temporal.
#  4. verificar-migracion.sh.
#  5. desplegar.sh: v2 (migración + vista + archivo nuevo), v3 no aditiva (aborta) y --rollback.
#  6. restaurar-cliente.sh --real con un respaldo de la versión anterior.
#  7. monitor.sh detecta un proceso detenido y su recuperación.
# Termina con el resumen PASS/FAIL y sale con 1 si algo falló.

set -uo pipefail
export LC_ALL=C.UTF-8

REPO_SRC=/repo
BARE=/srv/mise.git
STORAGE=/srv/storagebox
MISE_ROOT=/opt/mise
APP=$MISE_ROOT/app
S=$APP/scripts
LOGS=/tmp/escenario
mkdir -p "$LOGS"

PASSES=0
FAILS=()
paso()  { printf '\n=== %s\n' "$*"; }
pass()  { PASSES=$((PASSES + 1)); printf '  PASS  %s\n' "$1"; }
fail()  { FAILS+=("$1"); printf '  FAIL  %s\n' "$1"; }
# ok "<descripción>" <comando...>: PASS si el comando sale con 0
ok()    { local d="$1"; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }
# no "<descripción>" <comando...>: PASS si el comando FALLA
no()    { local d="$1"; shift; if "$@"; then fail "$d"; else pass "$d"; fi; }
# en_log "<descripción>" <log> <patrón>: PASS si el log tiene el patrón; si no, muestra el final
en_log() { if grep -q -- "$3" "$2"; then pass "$1"; else fail "$1"; tail -25 "$2" | sed 's/^/        /'; fi; }
fatal() { fail "$1"; resumen; exit 1; }
resumen() {
  printf '\n=== RESUMEN: %d PASS, %d FAIL\n' "$PASSES" "${#FAILS[@]}"
  local f
  for f in "${FAILS[@]}"; do printf '  FAIL  %s\n' "$f"; done
}

as_mise() { sudo -u mise -H "$@"; }
sql()     { sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
envval()  { grep -E "^$2=" "$MISE_ROOT/clients/$1/.env" | cut -d= -f2-; }
health()  { curl -fsS -m 5 "https://$1/api/health" 2>/dev/null | jq -r '.status // empty' 2>/dev/null; }
esperar_health() { local _i; for _i in $(seq 1 20); do [[ "$(health "$1")" == ok ]] && return 0; sleep 3; done; return 1; }
url_plana() { local u; u="$(envval "$1" "$2")"; printf '%s' "${u%%\?*}"; }
ambos_ok() { esperar_health pos.uno.test && esperar_health pos.dos.test; }
solo_localhost() { [[ -z "$(ss -ltnH '( sport = :3101 or sport = :3102 )' | awk '$4 !~ /^127\.0\.0\.1:/')" ]]; }
# Copia de trabajo de mise para publicar versiones en el repositorio local (que es de mise)
git_w() { chown -R mise:mise /tmp/w; as_mise git -C /tmp/w -c user.name=staging -c user.email=staging@localhost "$@"; }

# --- 0. Preparación del servidor -------------------------------------------------------
paso "0. Preparación del servidor (Docs/13 §1)"
rm -rf "$BARE" /tmp/w
# Solo para leer el repo montado (de otro dueño); los scripts corren sin safe.directory global
git -c safe.directory='*' clone -q --bare "$REPO_SRC" "$BARE" || fatal "clonar el repositorio montado"
RAMA="$(git -C "$BARE" symbolic-ref --short HEAD)"
chown -R mise:mise "$BARE"
as_mise git clone -q "$BARE" /tmp/w
git_w config core.fileMode false
# Los scripts y plantillas de operación que se prueban son los del árbol de trabajo
rsync -a --delete --exclude .gitkeep "$REPO_SRC/scripts/" /tmp/w/scripts/
for d in caddy pm2; do rsync -a --delete --exclude .gitkeep "$REPO_SRC/templates/$d/" "/tmp/w/templates/$d/"; done
git_w add -A scripts templates
git_w ls-files 'scripts/*.sh' | xargs -r sudo -u mise -H git -C /tmp/w update-index --chmod=+x
git_w commit -q -m "staging: scripts del árbol de trabajo" || true
git_w tag v1
git_w push -q origin "HEAD:$RAMA" --tags || fatal "publicar v1 en el repositorio local"
pass "repositorio local $BARE con v1 ($(git_w rev-parse --short HEAD), rama $RAMA)"

install -d -m 755 "$MISE_ROOT"
install -d -o mise -g mise -m 755 "$APP"
install -d -o mise -g mise -m 750 "$MISE_ROOT/clients" "$MISE_ROOT/backups"
install -d -m 755 "$MISE_ROOT/logs"
as_mise git clone -q "$BARE" "$APP" || fatal "clonar app/"
as_mise corepack prepare >/dev/null 2>&1 || true
( cd "$APP" && as_mise pnpm install --frozen-lockfile ) > "$LOGS/install.log" 2>&1 \
  || { tail -30 "$LOGS/install.log"; fatal "pnpm install --frozen-lockfile en app/"; }
( cd "$APP" && as_mise pnpm build ) > "$LOGS/build.log" 2>&1 \
  || { tail -30 "$LOGS/build.log"; fatal "pnpm build en app/"; }
ok "app/ compilada (backend/dist/server.js y frontend/dist/index.html)" \
  test -f "$APP/backend/dist/server.js" -a -f "$APP/frontend/dist/index.html"

install -m 644 "$APP/templates/pm2/ecosystem.config.cjs" "$MISE_ROOT/ecosystem.config.cjs"
# Caddy: la plantilla del servidor; en staging, certificados de la CA local de Caddy
# (local_certs) en vez de Let's Encrypt, y esa CA se agrega a la confianza del sistema.
install -d -m 755 /etc/caddy/clients
sed -e 's/__CORREO_OPERADOR__/operador@example.com/' -e 's/^\(\temail .*\)$/\1\n\tlocal_certs/' \
  "$APP/templates/caddy/Caddyfile" > /etc/caddy/Caddyfile
systemctl reload caddy && caddy trust >/dev/null 2>&1
ok "Caddy con la plantilla del servidor y CA local de confianza" \
  bash -c 'ls /usr/local/share/ca-certificates/ | grep -q Caddy'
env PATH="$PATH" pm2 startup systemd -u mise --hp /home/mise >/dev/null 2>&1
ok "pm2 startup systemd -u mise" systemctl is-enabled --quiet pm2-mise
install -d -m 755 "$STORAGE"
printf 'BACKUP_REMOTE=%s/\n' "$STORAGE" > "$MISE_ROOT/monitor.env"
chmod 600 "$MISE_ROOT/monitor.env"
IP="$(hostname -I | awk '{print $1}')"
for c in uno dos tres; do echo "$IP pos.$c.test" >> /etc/hosts; done

# --- 1. Alta de clientes ------------------------------------------------------------------
paso "1. Alta de clientes (nuevo-cliente.sh con seed)"
"$S/nuevo-cliente.sh" Uno 3101 pos.uno.test --nombre-comercial "Uno Staging" > "$LOGS/alta-uno.log" 2>&1
en_log "alta de Uno termina bien" "$LOGS/alta-uno.log" 'Listo: https://pos.uno.test'
"$S/nuevo-cliente.sh" Dos 3102 pos.dos.test --nombre-comercial "Dos Staging" --plan PRO > "$LOGS/alta-dos.log" 2>&1
en_log "alta de Dos termina bien" "$LOGS/alta-dos.log" 'Listo: https://pos.dos.test'
PW_UNO="$(grep -o 'cámbiala al entrar): .*' "$LOGS/alta-uno.log" | sed 's/.*: //')"
PW_DOS="$(grep -o 'cámbiala al entrar): .*' "$LOGS/alta-dos.log" | sed 's/.*: //')"
ok "las altas imprimen la contraseña temporal del administrador" test -n "$PW_UNO" -a -n "$PW_DOS"
ok "registry.csv: Uno y Dos ACTIVO" bash -c "grep -q '^Uno,3101,pos.uno.test,mise_uno,ACTIVO,MVP' $MISE_ROOT/clients/registry.csv && grep -q '^Dos,3102,pos.dos.test,mise_dos,ACTIVO,PRO' $MISE_ROOT/clients/registry.csv"
for c in uno dos; do
  ok "https://pos.$c.test/api/health = ok (Caddy + pm2)" test "$(health pos.$c.test)" = ok
  ok "https://pos.$c.test/ sirve la PWA" bash -c "curl -fsS https://pos.$c.test/ | grep -qi '<html'"
done
ok "seed de Uno: nombre comercial y un administrador" \
  test "$(sql -d mise_uno -c "SELECT trade_name FROM client_settings")|$(sql -d mise_uno -c 'SELECT count(*) FROM users')" = "Uno Staging|1"
ok "primer respaldo de la alta (backups/Uno/alta_*.dump)" compgen -G "$MISE_ROOT/backups/Uno/alta_*.dump"
login() { curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$2\"}" "https://$1/api/auth/login"; }
ok "login del admin de Uno en Uno (200)" test "$(login pos.uno.test "$PW_UNO")" = 200
no "la contraseña de Uno no entra en Dos" test "$(login pos.dos.test "$PW_UNO")" = 200

paso "1b. Validaciones y reversión de la alta"
no "nombre repetido (Uno) se rechaza" "$S/nuevo-cliente.sh" Uno 3109 pos.tres.test
no "puerto repetido (3101) se rechaza" "$S/nuevo-cliente.sh" Tres 3101 pos.tres.test
no "dominio que no resuelve se rechaza" "$S/nuevo-cliente.sh" Tres 3103 pos.nada.test
# Plantilla rota: falla el seed (paso 6) y se revierte todo lo anterior
cp -R "$APP/templates/restaurante-basico" "$APP/templates/roto"
echo '{ roto' > "$APP/templates/roto/roles.json"
no "alta con plantilla rota falla" "$S/nuevo-cliente.sh" Tres 3103 pos.tres.test --plantilla roto
rm -rf "$APP/templates/roto"
ok "la alta fallida no deja base, roles, carpeta, fila, pm2 ni Caddy" bash -c "
  [[ -z \"\$(sudo -u postgres psql -XqAt -c \"SELECT 1 FROM pg_database WHERE datname='mise_tres' UNION ALL SELECT 1 FROM pg_roles WHERE rolname LIKE 'mise_tres%'\")\" ]] &&
  [[ ! -e $MISE_ROOT/clients/Tres && ! -e /etc/caddy/clients/tres.caddy ]] &&
  ! grep -q '^Tres,' $MISE_ROOT/clients/registry.csv &&
  ! sudo -u mise -H pm2 jlist | jq -e '.[] | select(.name==\"mise-tres\")' >/dev/null"
ok "Uno sigue ok tras la alta fallida" test "$(health pos.uno.test)" = ok

paso "1c. Reinicio del servidor de procesos (pm2 resurrect)"
systemctl restart pm2-mise
ok "tras reiniciar pm2-mise, Uno y Dos vuelven" ambos_ok

# --- 2. Aislamiento -------------------------------------------------------------------------
paso "2. Aislamiento entre clientes"
PW_APP_DOS="$(url_plana Dos DATABASE_URL | sed -E 's#^[^:]+://[^:]+:([^@]+)@.*#\1#')"
no "el rol de Dos no puede conectarse a la base de Uno" \
  env PGPASSWORD="$PW_APP_DOS" psql -X -h localhost -U mise_dos_app -d mise_uno -c 'SELECT 1'
RO_UNO="$(url_plana Uno DATABASE_URL_RO)"
ok "el rol de solo lectura de Uno lee semantic.bills_paid" psql -X -q "$RO_UNO" -c 'SELECT count(*) FROM semantic.bills_paid'
no "el rol de solo lectura de Uno no lee public.users" psql -X -q "$RO_UNO" -c 'SELECT count(*) FROM users'
no "el rol de solo lectura de Uno no escribe" psql -X -q "$RO_UNO" -c 'CREATE TABLE semantic.x (id int)'
ok "JWT_SECRET distinto por cliente" test "$(envval Uno JWT_SECRET)" != "$(envval Dos JWT_SECRET)"
ok ".env 600 de mise" test "$(stat -c '%a %U' $MISE_ROOT/clients/Uno/.env)" = "600 mise"
ok "los backends escuchan solo en 127.0.0.1" solo_localhost

# --- 3. Respaldos -----------------------------------------------------------------------------
paso "3. Respaldos y restauración temporal"
F="$("$S/respaldo-cliente.sh" Uno --tipo manual 2>/dev/null)"
ok "respaldo-cliente.sh Uno (archivo 640 de mise)" test -f "$F" -a "$(stat -c '%a %U' "$F" 2>/dev/null)" = "640 mise"
no "respaldo-cliente.sh de un cliente inexistente falla" "$S/respaldo-cliente.sh" NoExiste
"$S/respaldo.sh" > "$LOGS/respaldo.log" 2>&1
ok "respaldo.sh sale bien con copia externa (BACKUP_REMOTE local)" grep -q 'Respaldo diario completo' "$LOGS/respaldo.log"
ok "la copia externa tiene los diarios de Uno y Dos" bash -c "compgen -G '$STORAGE/Uno/daily/*.dump' && compgen -G '$STORAGE/Dos/daily/*.dump'" >/dev/null
DIARIO_UNO="$(find "$MISE_ROOT/backups/Uno/daily" -name '*.dump' -printf '%T@ %p\n' | sort -rn | head -n 1 | cut -d' ' -f2-)"
ok "prueba-restauracion.sh Uno" "$S/prueba-restauracion.sh" Uno
ok "prueba-restauracion.sh borra mise_restore_test" test -z "$(sql -c "SELECT 1 FROM pg_database WHERE datname='mise_restore_test'")"
"$S/restaurar-cliente.sh" Uno "$DIARIO_UNO" > "$LOGS/temporal.log" 2>&1
TEMP="$(grep -o 'mise_uno_restaurada_[0-9_]*' "$LOGS/temporal.log" | head -1)"
ok "restauración en base temporal ($TEMP) con conteos" grep -q 'Restaurada: .*users=1' "$LOGS/temporal.log"
ok "--borrar-temporal la borra" bash -c "'$S/restaurar-cliente.sh' --borrar-temporal '$TEMP' >/dev/null && [[ -z \"\$(sudo -u postgres psql -XqAt -c \"SELECT 1 FROM pg_database WHERE datname='$TEMP'\")\" ]]"
no "--borrar-temporal no borra una base de cliente" "$S/restaurar-cliente.sh" --borrar-temporal mise_uno
# Cambio posterior al respaldo: la restauración real debe deshacerlo
sql -d mise_uno -c "UPDATE client_settings SET trade_name = 'CAMBIADO DESPUES DEL RESPALDO'"

# --- 4. verificar-migracion ---------------------------------------------------------------------
paso "4. verificar-migracion.sh"
printf 'CREATE TABLE "a" (id int);\nALTER TABLE "b" ADD COLUMN "c" text NOT NULL DEFAULT '"''"';\n' > /tmp/bien.sql
printf 'ALTER TABLE "b" DROP COLUMN "c";\n' > /tmp/mal1.sql
printf 'ALTER TABLE "b" ADD COLUMN "d" int NOT NULL;\n' > /tmp/mal2.sql
printf 'DROP TABLE "b"; -- verificar-migracion: permitido tabla de prueba\n' > /tmp/permitido.sql
ok "acepta una migración aditiva" "$S/verificar-migracion.sh" --archivos /tmp/bien.sql
no "rechaza DROP COLUMN" "$S/verificar-migracion.sh" --archivos /tmp/mal1.sql
no "rechaza NOT NULL sin DEFAULT" "$S/verificar-migracion.sh" --archivos /tmp/mal2.sql
ok "acepta la excepción escrita" "$S/verificar-migracion.sh" --archivos /tmp/permitido.sql

# --- 5. Despliegue ------------------------------------------------------------------------------
paso "5. desplegar.sh (v2: migración + vista + archivo nuevo; v3 no aditiva; --rollback)"
MIG=backend/prisma/migrations/20991231000000_staging_check
mkdir -p "/tmp/w/$MIG"
echo 'CREATE TABLE "staging_deploy_check" ("id" INTEGER NOT NULL PRIMARY KEY);' > "/tmp/w/$MIG/migration.sql"
echo "CREATE OR REPLACE VIEW semantic.staging_check AS SELECT 'v2'::text AS version;" \
  > /tmp/w/backend/sql/semantic/99_staging_check.sql
echo v2 > /tmp/w/frontend/public/staging-version.txt
git_w add -A && git_w commit -q -m "staging: v2" && git_w tag v2
mkdir -p "/tmp/w/${MIG}_drop"
echo 'DROP TABLE "staging_deploy_check";' > "/tmp/w/${MIG}_drop/migration.sql"
git_w add -A && git_w commit -q -m "staging: v3 no aditiva" && git_w tag v3
git_w push -q origin "HEAD:$RAMA" --tags || fail "publicar v2 y v3 en el repositorio local"
as_mise git -C "$APP" fetch -q --tags origin
ok "verificar-migracion.sh v1..v2 acepta" env REPO="$APP" "$S/verificar-migracion.sh" v1 v2
no "verificar-migracion.sh v2..v3 rechaza" env REPO="$APP" "$S/verificar-migracion.sh" v2 v3
no "verificar-migracion.sh con una referencia inexistente falla" env REPO="$APP" "$S/verificar-migracion.sh" noexiste v2

"$S/desplegar.sh" v2 > "$LOGS/deploy-v2.log" 2>&1
en_log "desplegar.sh v2 termina bien" "$LOGS/deploy-v2.log" 'Listo: v2 en 2 cliente'
for c in uno dos; do
  ok "v2: migración aplicada en mise_$c" test -n "$(sql -d mise_$c -c "SELECT to_regclass('public.staging_deploy_check')")"
  ok "v2: vista semantic.staging_check en mise_$c (dueño: rol de la app)" \
    test "$(sql -d mise_$c -c "SELECT viewowner FROM pg_views WHERE schemaname='semantic' AND viewname='staging_check'")" = "mise_${c}_app"
  ok "v2: health ok en pos.$c.test" test "$(health pos.$c.test)" = ok
done
RO_DOS="$(url_plana Dos DATABASE_URL_RO)"
ok "v2: el rol de solo lectura lee la vista nueva" test "$(psql -XqAt "$RO_DOS" -c 'SELECT version FROM semantic.staging_check')" = v2
ok "v2: el frontend nuevo se sirve (staging-version.txt)" test "$(curl -fsS https://pos.uno.test/staging-version.txt)" = v2
ok "v2: respaldos pre-despliegue de cada base" bash -c "compgen -G '$MISE_ROOT/backups/Uno/predeploy/*_v2.dump' && compgen -G '$MISE_ROOT/backups/Dos/predeploy/*_v2.dump'" >/dev/null
ok "v2: dist anterior en dist.prev (backend, frontend, shared)" \
  test -d "$APP/backend/dist.prev" -a -d "$APP/frontend/dist.prev" -a -d "$APP/shared/dist.prev"
ok "v2: anotado en deploys.log" grep -q $'\tv2\t' "$MISE_ROOT/deploys.log"
ok "v2: no quedan worktrees de compilación" test -z "$(ls -A $MISE_ROOT/build 2>/dev/null)"

"$S/desplegar.sh" v3 > "$LOGS/deploy-v3.log" 2>&1
ok "desplegar.sh v3 (DROP TABLE) se aborta" grep -q 'Migración no aditiva' "$LOGS/deploy-v3.log"
ok "v3 abortado: app/ vuelve a v2" test "$(as_mise git -C "$APP" rev-parse HEAD)" = "$(git_w rev-parse v2)"
ok "v3 abortado: la tabla sigue en mise_uno" test -n "$(sql -d mise_uno -c "SELECT to_regclass('public.staging_deploy_check')")"

"$S/desplegar.sh" --rollback > "$LOGS/rollback.log" 2>&1
en_log "desplegar.sh --rollback termina bien" "$LOGS/rollback.log" 'Rollback listo'
ok "rollback: se sirve el frontend anterior" test "$(curl -fsS https://pos.uno.test/staging-version.txt)" != v2
ok "rollback: health ok en Uno y Dos" test "$(health pos.uno.test)|$(health pos.dos.test)" = "ok|ok"

# --- 6. Restauración real ------------------------------------------------------------------------
paso "6. restaurar-cliente.sh --real (respaldo de v1 sobre la base viva de Uno)"
"$S/restaurar-cliente.sh" Uno "$DIARIO_UNO" --real --si > "$LOGS/restaurar-real.log" 2>&1
en_log "restauración real termina bien" "$LOGS/restaurar-real.log" 'Listo: Uno restaurado'
ok "real: el cambio posterior al respaldo se deshizo" test "$(sql -d mise_uno -c 'SELECT trade_name FROM client_settings')" = "Uno Staging"
ok "real: migraciones nuevas aplicadas sobre el respaldo viejo" test -n "$(sql -d mise_uno -c "SELECT to_regclass('public.staging_deploy_check')")"
ok "real: vistas semantic aplicadas (staging_check)" test "$(psql -XqAt "$RO_UNO" -c 'SELECT version FROM semantic.staging_check')" = v2
ok "real: respaldo de seguridad antes de restaurar" compgen -G "$MISE_ROOT/backups/Uno/manual/*_antes-de-restaurar.dump"
no "real: el rol de Dos sigue sin poder conectarse a mise_uno" \
  env PGPASSWORD="$PW_APP_DOS" psql -X -h localhost -U mise_dos_app -d mise_uno -c 'SELECT 1'
ok "real: login del admin de Uno sigue funcionando" test "$(login pos.uno.test "$PW_UNO")" = 200
ok "real: Dos no se tocó" test "$(sql -d mise_dos -c 'SELECT trade_name FROM client_settings')|$(health pos.dos.test)" = "Dos Staging|ok"

# --- 7. Monitor ----------------------------------------------------------------------------------
paso "7. monitor.sh (sin Telegram: los avisos salen en la consola)"
"$S/monitor.sh" > "$LOGS/monitor1.log" 2>&1
ok "monitor.sh corre sin alertas de proceso con todo arriba" bash -c "! grep -q 'proceso' $LOGS/monitor1.log"
as_mise pm2 stop mise-dos >/dev/null
"$S/monitor.sh" > "$LOGS/monitor2.log" 2>&1
ok "monitor.sh detecta mise-dos detenido" grep -q 'ALERTA\] mise-dos: proceso stopped' "$LOGS/monitor2.log"
as_mise pm2 start mise-dos >/dev/null
esperar_health pos.dos.test
"$S/monitor.sh" > "$LOGS/monitor3.log" 2>&1
ok "monitor.sh avisa que se resolvió" grep -q 'RESUELTO\] mise-dos: proceso' "$LOGS/monitor3.log"

resumen
[[ ${#FAILS[@]} -eq 0 ]]
