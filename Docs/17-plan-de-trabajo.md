# 17 — Plan de trabajo para 2 personas

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** No se escribe ninguna línea de código hasta que esta documentación esté terminada y aprobada. La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

> **Desde el 2026-12-17 trabaja una sola persona: Deniscito (PA-062).** Pablito deja el proyecto; todo lo pendiente de Persona 1 y lo que venga es de Deniscito, en la rama `dev-denis`. Las tablas de reparto se dejan como historia de quién hizo cada módulo.
>
> Estado: ✅ **Aprobado** por RENGO (2026-11-12). Las semanas siguen el Gantt de [15-roadmap.md](15-roadmap.md) (duraciones confirmadas, S-22). Las carpetas están en [19-estructura-del-proyecto.md](19-estructura-del-proyecto.md).

## 1. Cómo se reparte: por módulos

Cada persona es dueña de **módulos completos**: su pantalla, su API, sus tablas y sus contratos. Así cada una puede probar su módulo de punta a punta sin esperar a la otra.

| | **Persona 1 (Pablito) — Sala y caja** | **Persona 2 (Deniscito) — Cocina y gestión** |
|---|---|---|
| Frontend `frontend/src/modules/` | `mesero/`, `caja/` | `cocina/`, `auth/`, `admin/`, `reportes/` |
| Frontend `frontend/src/core/` | `offline/` | `realtime/`, `print/` (transportes y comanda), `session/`, `config/` |
| Backend `backend/src/modules/` | `floor/`, `orders/`, `billing/`, `cash/`, `sync/` | `kitchen/`, `auth/`, `config/`, `catalog/`, `realtime/`, `recipes/`, `reports/`, `ai/`, `audit/`, `system/` |
| `shared/` | `contracts/` de sus módulos, `domain/billing`, `domain/folios` | `contracts/` de sus módulos, `contracts/errors` |
| Otros | `scripts/`, `templates/caddy`, `templates/pm2` | `templates/seed`, `templates/restaurante-basico`, `backend/sql/semantic` |
| Documentos que mantiene | 05 (pasos 1–4 y 9–14), 09, RPT de caja en 12, 13 | 05 (pasos 5–8), 10, 11, 12, 18 |
| Pruebas | PR-001, PR-008 a PR-017, PR-100–102, PR-104–107, PR-200–220, PR-500–506 | PR-002 a PR-007, PR-018 a PR-026, PR-103, PR-108, PR-300–304, PR-400–408 |

**De los dos (los construye Deniscito en la Semana 0; después son de los dos y se cambian solo avisando):** `frontend/src/app/`, `frontend/src/styles/`, `frontend/src/core/api/`, `core/ui/`, `core/format/`, `shared/domain/orders`, `shared/domain/ids`, `backend/src/core/`. En `core/print/documents/` cada uno hace los impresos de su módulo: comanda (Persona 2); pre-cuenta, recibo, corte y movimientos (Persona 1).

**Asignación (PA-047, resuelta 2026-11-12):** Persona 1 (P1, Sala y caja) = **Pablito** · Persona 2 (P2, Cocina y gestión) = **Deniscito**.

### 1.1 Dónde se tocan los dos módulos

| Punto de contacto | Quién lo hace | Cómo no se estorban |
|---|---|---|
| El mesero **envía** un pedido; cocina lo **acepta** y lo marca **listo** | `orders` (P1) crea pedidos e ítems; `kitchen` (P2) cambia `accepted_at`, `ready_at` y el estado | Las transiciones de estado se definen una vez en `shared/domain/orders`; la tabla `orders` está en `orders.prisma` (P1) y P2 pide los cambios |
| La cocina avisa "listo" al mesero | P2 emite `order.ready` en `realtime`; P1 lo muestra en `mesero` | El evento está definido en `shared/contracts/realtime` |
| El mesero necesita el menú y el login | P2 (`catalog`, `auth`) | P2 los entrega primero (H1, semanas 1–2). Mientras, P1 usa el menú de `templates/restaurante-basico` y un usuario de desarrollo |
| La comanda se imprime desde el celular del mesero (también sin internet) | P2 hace `core/print` y el documento comanda; P1 lo llama al enviar | P1 usa la función de impresión que expone `core/print`, sin cambiarla |
| Sin internet, el KDS no recibe pedidos | P1 (`sync`, `core/offline`) | P2 solo muestra el banner y la etiqueta "LLEGÓ TARDE" en el KDS |

## 2. Semana 0 (cimientos)

5–8 días hábiles `[SUPUESTO]` (S-43), al aprobar la documentación. **Los cimientos los hace Deniscito (P2)** (RENGO, 2026-11-12): son lo que tiene que existir antes de que Pablito tome sus módulos. Pablito revisa cada entregable y avanza en lo suyo que no depende de los cimientos.

> **Avance (2026-11-12):** Semana 0 de Deniscito completa (entregables 1 a 5 y 7, y los contratos v1 de `auth`, `catalog` y `config` del entregable 6; el de `orders` es de Pablito). **H1 de Deniscito adelantado:** `auth`, `audit`, `config` + `admin` (restaurante, dispositivos) y `catalog` + `admin` (menú), con pantallas, y los temas que pasan el validador (PA-057 para los otros 3). Pendiente de H1 para Deniscito: `core/print` (después de la prueba con la impresora, R-01). Supuestos asumidos por Claude en doc 16 §2b, a revisar al cerrar H1.

> **Avance (2026-11-18), Pablito:** contrato v1 de `orders` (Semana 0). H1: `scripts/nuevo-cliente.sh` y plantillas de Caddy y pm2 (falta probarlos en el VPS de staging); **`floor` backend, primera parte**: zonas, mesas (crear, editar, bloquear, dar de baja), mapa `GET /api/floor`, abrir mesa y para llevar con la Cuenta 1, consultar y cambiar comensales, con 21 pruebas contra PostgreSQL. Después, **unir, trasladar y transferir** (27 pruebas en `floor`): el backend de `floor` de H1 está completo. Después, **`core/offline`** (outbox en IndexedDB con reintentos e `Idempotency-Key`), **idempotencia en el servidor** (`sync_operations`) y **pantallas de `mesero`** (mapa por zonas, abrir mesa y para llevar, detalle con comensales y cuentas, trasladar, unir y transferir), probadas en pantalla a 360 px con y sin conexión. Pendiente de H1 para Pablito: servidor de staging (espera a RENGO). **Esperando a Deniscito:** pantalla de administración de zonas y mesas, ventana de 🔑 (PIN del gerente), tiempo real (H2) y zonas/mesas de ejemplo en las plantillas.

> **Avance (2026-11-22), Deniscito:** lo que esperaba Pablito para cerrar H1, en `dev-denis`: **Configuración › Mesas** (`/admin/mesas`: zonas, mesas, bloquear, dar de baja), **ventana 🔑** en `core/session` (`AuthorizationDialog`, `useAuthorizationPrompt`, `authorizationRequired`) con `GET /api/auth/device-users?permission=`, y **zonas y mesas de ejemplo** (`templates/restaurante-basico/tables.json`, seed con `--with-tables`). **Le toca a Pablito:** usar la ventana 🔑 en `mesero` (hoy muestra el aviso de SC-38) agregando `authorization` al cuerpo de unir, trasladar y transferir. Después, **`core/print`** sin la impresora: documento de impresión independiente del transporte, ESC/POS, XML ePOS, transportes `epos-lan` y `webusb`, 2 reintentos y **página de prueba** en Configuración › Impresoras (`/admin/impresoras`). Probado de punta a punta en el navegador contra un simulador de impresora ePOS (imprime y avisa "sin papel" tras los reintentos). **Pendiente de H1 para Deniscito:** probar con la impresora Epson real desde Android e iPhone (R-01, SC-44).

> **Avance (2026-11-22), Pablito:** ventana 🔑 en `mesero` (abrir mesa, para llevar, comensales, trasladar, unir, transferir) con `useAuthorizedAction`; la acción se repite por la outbox con `authorization`. `PATCH` comensales acepta 🔑 para la mesa de otro mesero. Probado en el navegador (PIN incorrecto y correcto). **H1 de Pablito completo salvo el servidor de staging** (espera a RENGO). Siguiente: `orders` (H2), que necesita la decisión de PA-055.

> **Avance (2026-11-22), Pablito, H2:** **`orders` backend** (migración `h2_orders`: enviar ronda con folio, número de ronda, modificadores, combos e idempotencia; listar rondas; entregar; cancelar ítem con motivo y 🔑; 19 pruebas) y **`billing` parte de sala** (listar, crear y renombrar cuentas, mover ítems, separar unidades; totales calculados por el servidor; 7 pruebas). Unir mesas también mueve los pedidos. **`mesero`**: tomar pedido (menú por categoría, modificadores con sus reglas, cantidad, nota, borrador guardado en el celular, revisar y enviar por la outbox), rondas con su estado en la mesa y "Marcar entregado"; probado en el navegador a 360 px. **Esperando a Deniscito:** `id` de los grupos de combo en `GET /api/menu` (SC-51), lectura de motivos `CANCEL_ITEM` para el mesero (para la pantalla de cancelar ítem), tiempo real (aviso "listo" con vibración), cocina y comandas. **Pendiente de RENGO:** PA-058 (entregar sin KDS). Falta en `mesero`: pantallas de cuentas (crear, mover, separar; el backend ya está) y cancelar ítem.

| # | Entregable | Quién |
|---|---|---|
| 1 | Archivos de configuración de la raíz: `package.json` y `pnpm-workspace.yaml` (pnpm, doc 19 §7), `tsconfig`, lint, formato, Vitest, reglas entre módulos con dependency-cruiser (doc 19 §8), `.gitignore`, `.env.example` | P2 |
| 2 | CI: typecheck, lint, reglas entre módulos (`pnpm check:boundaries`) y pruebas | P2 |
| 3 | `backend/src/core`: `.env` con Zod, Prisma, Fastify en `127.0.0.1`, `GET /api/health`, errores, logger, verificación de JWT y permisos | P2 |
| 4 | `frontend/src/app`, `styles` (tokens de doc 18 y sistema de temas), `core/api`, `core/ui` con los componentes base, `core/format` | P2; P1 revisa |
| 5 | `shared/contracts/errors`, `shared/domain/orders` (estados) y `shared/domain/ids` | P2; P1 revisa los estados de `orders` |
| 6 | Contratos v1 de `auth`, `catalog` y `orders`, que son los que conectan los dos módulos | Cada uno los suyos; el otro los revisa |
| 7 | `templates/seed` y `templates/restaurante-basico` con un menú de prueba | P2 |

**Mientras tanto, Pablito (P1):** revisa los entregables 1 a 5 (sobre todo los estados de `shared/domain/orders`, que son de su módulo), escribe el contrato v1 de `orders` (entregable 6), prepara el servidor de staging y las plantillas de Caddy y pm2, empieza `scripts/nuevo-cliente.sh` y termina los bocetos de mesero y caja. Sus módulos (`floor`, outbox, `orders`…) empiezan en H1, cuando los cimientos estén terminados.

## 3. Reglas para trabajar por separado e integrar después

1. **Cada uno edita sus carpetas** (§1). Para tocar algo del otro, se le avisa. **Si una tarea del otro es del mismo hito, se puede avanzar** para no quedar bloqueado: se anota en §3.1 y en el Control de cambios (2026-11-23).
2. **El contrato va primero.** Un endpoint, campo o evento nuevo se agrega primero a [08](08-api.md) o [07](07-modelo-de-datos.md), después a `shared/contracts/<modulo>`, y el dueño del otro lado lo revisa.
3. **Esquema Prisma por módulo** (`backend/prisma/schema/<modulo>.prisma`): cada uno edita solo los archivos de sus módulos.
4. **Migraciones:** cada uno genera las suyas, solo aditivas. Al integrar, quien integra en segundo lugar vuelve a generar su migración encima de la del otro.
5. **No se crean carpetas fuera de [19](19-estructura-del-proyecto.md)** sin agregarlas primero al documento.
6. **Control de cambios del README:** cada quien agrega sus filas al final; si hay conflicto al integrar, se conservan las dos.
7. **Cada quien trabaja en su rama** (`dev-pablo`, `dev-denis`) y los cambios llegan a `main` por merge (pull request). Así desde la tarde del 2026-11-23; antes, esa misma mañana, se trabajó directo en `main`. `git pull` antes de empezar; un commit corto por cada cambio, a nombre de quien trabaja aunque lo prepare Claude.
8. **Cada hito termina con una integración y una demo conjunta** con las pruebas indicadas de [14](14-plan-de-pruebas.md). No se empieza el siguiente hito hasta que la demo pase.

### 3.1 Tareas reasignadas

Tareas que hizo la otra persona para no quedar bloqueada (regla 1). El dueño del módulo no cambia.

| Fecha | Tarea | Hito | Dueño | La hizo | Motivo |
|---|---|---|---|---|---|
| 2026-12-06 | #23 (cierre): `POST /api/sync/push` por lotes y `GET /api/sync/pull`, cambio de usuario por PIN sin conexión (SC-75); pase de mesa por QR fuera del MVP (SC-78) | H4 | Pablito (`sync`, `core/offline`) | Deniscito | El usuario pidió cerrar H4 sin esperar |
| 2026-12-06 | #25 (cierre): pruebas de los scripts en un staging simulado (Ubuntu + systemd en Docker, `scripts/probar-staging-docker.sh`) con 7 correcciones | H4 | Pablito (`scripts/`) | Deniscito | No hay VPS de staging todavía |
| 2026-11-30 | #23 (parte): traspaso por QR (`core/offline/qr`, llave de sucursal `GET /api/sync/offline-key`), detección de conexión (`core/offline/connectivity.ts`), folios temporales, conflictos (`sync_conflicts`, rutas y pantalla `admin/conflictos`), cobro de pre-cuenta por QR (`fromQr` en `bills/:id/pay`, caja), copias sin original (`qr-orphans`), registro de cortes (`connectivity_logs`), RPT-060 y RPT-061, regla "a cargo" sin conexión (`ownerDeviceId`) | H4 | Pablito (`sync`, `core/offline`) | Deniscito | Diseño conjunto con el KDS sin conexión; acordado con Pablito |
| 2026-11-30 | #25 Operación: `desplegar.sh` (worktree aparte, `dist.prev` y `--rollback`), `verificar-migracion.sh`, `respaldo-cliente.sh`, `respaldo.sh` (diario, semanal, mensual, retención y copia externa), `restaurar-cliente.sh` (temporal o real), `prueba-restauracion.sh` (mensual) y `monitor.sh` con avisos por Telegram; `comun.sh` con lo compartido. Respaldo, restauración temporal, prueba mensual y monitor probados contra PostgreSQL 18 en Docker; `desplegar.sh` y la restauración real se prueban en staging | H4 | Pablito (`scripts/`) | Deniscito | Acuerdo de avanzar sin esperar al otro (regla 1); el plan ya preveía que P2 tomara `scripts/` (§6) |
| 2026-11-23 | #22 Recetas y costeo (parte 2, cierra #22): pantallas Configuración › Insumos (crear, editar, cambiar costo con historial y productos afectados) y Configuración › Costeo (receta por producto y modificador, objetivo del restaurante, por categoría y por producto, precio sugerido, margen y alerta, filtro "solo bajo el objetivo"). Se ocultan si la licencia apaga `recipes` | H3 | Deniscito (`admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #22 Recetas y costeo (parte 1, API): insumos con historial de costo, unidades y conversiones, recetas por producto y modificador con merma, objetivos de costo (producto > categoría > restaurante), precio sugerido, margen y alerta, productos afectados al cambiar un costo y costo congelado en la venta (RF-139). Falta la pantalla | H3 | Deniscito (`recipes`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 6, cierra #21): plantillas de ticket. Pantalla Configuración › Tickets con vista previa; todos los impresos (comanda, pre-cuenta, recibo, corte, movimientos) usan encabezado, pie, logo y papel de su plantilla (`core/print`, `core/config`); `TextArea` nuevo en `core/ui` | H3 | Deniscito (`config`, `admin`, `core/print`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 5): lista de dispositivos de la sucursal, renombrar y revocar (no el propio). Impresoras y rutas: no se hacen (ADR-003 actualizado, diálogo del sistema) | H3 | Deniscito (`auth`, `admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 4): cajas (`cash`, de Pablito): crear, editar fondo y conteo, mover la principal y desactivar; pantalla Configuración › Cajas | H3 | Deniscito (`admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 3): métodos de pago (`billing`, de Pablito) y motivos (`config`, de Deniscito): crear, editar, desactivar y ordenar; pantallas Configuración › Métodos de pago y Motivos | H3 | Deniscito (`config`, `admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 2): roles y permisos. `GET /api/permissions`, crear, editar y borrar roles, topes de descuento por rol (`config.discounts`); pantalla Configuración › Roles. Además: nadie da ni toca permisos que no tiene (el gerente no crea administradores) | H3 | Deniscito (`auth`, `admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #21 Administración (parte 1): usuarios. `GET/POST/PUT /api/users`, `POST /api/users/:id/pin`, `GET /api/roles`; pantalla Configuración › Usuarios (crear, editar roles y sucursales, desactivar, desbloquear, cambiar contraseña, poner o quitar PIN). Faltan roles y permisos, métodos de pago, motivos, cajas, dispositivos e impresoras | H3 | Deniscito (`auth`, `admin`) | Pablito | Acuerdo de avanzar sin esperar al otro (regla 1) |
| 2026-11-23 | #20 Corte y reapertura: empezar corte (deja de recibir efectivo), cerrar a ciegas con conteo por denominación o total, diferencia con comentario obligatorio sobre el umbral, reporte congelado e impreso; reabrir cuentas pagadas todo en efectivo del mismo día con `REVERSO_REAPERTURA` en el turno abierto (🔑 si hace falta); Caja muestra pagadas hoy y reabiertas | H3 | Pablito (`cash`, `billing`, `caja`, impresos) | Deniscito | Deniscito autorizó avanzar H3 |
| 2026-11-23 | #19 Cobro (parte 3): la Caja lista lo que hay por cobrar y abre la pantalla de cuentas de cada mesa para cobrar, descontar o imprimir pre-cuenta. Queda para #20/reportes: el reparto de la propina según `client_settings.tip_distribution` (la propina ya queda guardada por cuenta, con quién cobró y el mesero) | H3 | Pablito (`caja`) | Deniscito | Deniscito autorizó avanzar H3 |
| 2026-11-23 | #19 Cobro (parte 2): descuentos sobre la cuenta o un ítem (porcentaje o monto, motivo, tope por rol, 🔑 sin tope), totales recalculados por el servidor, ventana de descuento en Cuentas | H3 | Pablito (`billing`, `mesero`) | Deniscito | Deniscito autorizó avanzar H3 |
| 2026-11-23 | #19 Cobro (parte 1): `POST /api/bills/:id/pay` (pagos mixtos, cambio solo en efectivo, propina, efectivo al turno de la caja que cobra o de la principal, folio de recibo, NIT/CF, cierra y libera la mesa), métodos de pago, recibo impreso y ventana de cobro del mesero. Pendiente: descuentos con límites y 🔑, cobro desde la pantalla de Caja | H3 | Pablito (`billing`, `caja`, `mesero`, impresos) | Deniscito | Deniscito autorizó avanzar H3 |
| 2026-11-23 | #18 Turno de caja: cajas, abrir turno (solo en línea, fondo fijo o variable con sugerido), retiros y depósitos con motivo y 🔑, esperado solo con `cash.view_expected`; pantalla Caja | H3 | Pablito (`cash`, `caja`) | Deniscito | Deniscito autorizó avanzar H3 |
| 2026-11-23 | Estados derivados de la mesa en el mapa (`service` en `GET /api/floor`: lista, con pedido en cocina, pre-cuenta) con los colores de doc 18 §5.1 | H2 | Pablito (`floor`, `mesero`) | Deniscito | Cerrar H2 |
| 2026-11-23 | #17 Cuentas en el mesero (crear, renombrar, mover ítems, separar unidades) y pre-cuenta: endpoint `POST /api/bills/:id/precheck` (PRECUENTA, propina sugerida, entrega automática S-09, reimpresión con 🔑) e impreso de pre-cuenta | H2 | Pablito (`billing`, `mesero`, impresos) | Deniscito | Seguir el orden del plan |
| 2026-11-23 | #16 Aviso "listo" al mesero: sonido + vibración + aviso fijo sobre todas sus pantallas hasta entregar (se guarda en el dispositivo; llega también al reconectar); `MeseroLayout` escucha el tiempo real una sola vez | H2 | Pablito (`mesero`) | Deniscito | Seguir el orden del plan |
| 2026-11-23 | Imprimir la comanda desde el mesero (al enviar, reimprimir por ronda, cancelación) | H2 | Pablito (`mesero`) | Deniscito | Conectar la comanda (#14) con la toma de pedido |
| 2026-11-23 | Publicar eventos de tiempo real desde `floor`, `orders` y `billing`; el mesero vuelve a leer al recibirlos (`mesero/api/realtime-sync.ts`) | H2 | Pablito | Deniscito | Conectar el tiempo real (#13) con la sala |
| 2026-11-23 | Cancelar ítem enviado desde el mesero: motivo obligatorio (`GET /api/reasons`), nota opcional, 🔑 si falta `order.cancel_sent`; los motivos se descargan con el mapa | H2 | Pablito (`mesero`) | Deniscito | Seguir el orden del plan |
| 2026-11-23 | Vender combos en el mesero: elegir cada grupo del combo y los modificadores de cada componente; se ven en el pedido (SC-51) | H2 | Pablito (`mesero`) | Deniscito | Seguir el orden del plan sin esperar |
| 2026-11-23 | Abrir mesa y enviar pedidos sin conexión: mesa local en el caché (`mesero/api/local-occupancy.ts`), `runOperation` responde "guardado" si espera detrás de otra acción, el menú se descarga desde el mapa | H1 | Pablito (`mesero`, `core/offline`) | Deniscito | Error encontrado en la prueba: sin conexión la mesa no se abría y "Enviar a cocina" se quedaba girando |
| 2026-11-23 | Comensales con − y + en el detalle de la mesa (sin ventana "Cambiar"), número editable, se guarda solo | H1 | Pablito (`mesero`) | Deniscito | Pedido de RENGO en la prueba |

## 4. Orden en que se construyen los módulos

### 4.1 Criterios
1. **No negociables primero.** Son de tres tipos:
   - 🔒 **Seguridad y acceso**: sin esto nada se puede probar con usuarios reales.
   - 🧱 **Cimientos caros de agregar después**: si un módulo se construye sin ellos, hay que rehacerlo.
   - 🚀 **Requisitos para salir a producción**: no se instala en el restaurante sin ellos.
2. **Después, el orden del flujo operativo** ([05 §2](05-flujos-y-estados.md#2-pasos-del-flujo-operativo)): menú → mesa → pedido → cocina → entrega → cuenta → cobro → corte.
3. **Al final, lo que no detiene el servicio**: recetas, reportes, chatbot.

### 4.2 Orden

| # | Módulo | Qué incluye | Tipo | Depende de | Persona | Hito |
|:-:|---|---|:-:|---|:-:|:-:|
| 1 | Cimientos del backend (`backend/src/core`, `system`) | `.env` validado, escucha en `127.0.0.1`, `GET /api/health`, errores, logs con etiquetas, montos en `numeric` | 🧱 | — | P2 | S0 |
| 2 | Cimientos compartidos (`shared/domain/ids`, `contracts/errors`) | ULID, formato de errores | 🧱 | — | P2 | S0 |
| 3 | Cimientos del frontend (`app`, `styles`, `core/api`, `core/ui`) | Rutas, sistema de temas con Botanical Graphite como único tema y validador de contraste (doc 18 §8, +2–3 días), componentes base, cliente `/api` relativo, PWA instalable | 🧱 | 1 | P2 | S0 |
| 4 | **Login y permisos** (`auth`) | ~~Emparejar dispositivo~~ (se quitó el 2026-12-06, SC-74: el equipo se registra solo), login con usuario + contraseña o usuario + PIN, JWT por cliente (15 min, se refresca; vence a las 12 h sin actividad), permisos en el backend, 🔑, bloqueo por intentos | 🔒 | 1, 2 | P2 | H1 (sem. 1–2) |
| 5 | **Bitácora** (`audit`) | Registro de solo `INSERT`; cada módulo la usa desde su primera acción sensible | 🧱 | 4 | P2 | H1 |
| 6 | **Configuración y licencia** (`config`, `core/config`) | Datos del restaurante, sucursal, regionales, módulos activos (`403 MODULE_DISABLED`), `config/public` | 🔒🧱 | 4 | P2 | H1 |
| 7 | **Outbox e idempotencia** (`core/offline` base + `Idempotency-Key` en el backend) | Toda acción operativa pasa por la outbox desde el día 1, aunque todavía no haya modo sin internet (doc 09 §4.2) | 🧱 | 3 | P1 | H1 |
| 8 | Menú (`catalog`) | Categorías, productos, modificadores, combos, agotados, imágenes cacheables | Flujo | 4, 6 | P2 | H1 |
| 9 | Mesas y ocupaciones (`floor` + `mesero`) | Zonas, mesas, abrir mesa, para llevar, unir, trasladar, transferir | Flujo (paso 2) | 4, 7 | P1 | H1 |
| 10 | Alta de cliente y staging (`scripts/nuevo-cliente.sh`) | Para integrar en un servidor igual a producción desde el primer hito | 🚀 | 1 | P1 | H1 |
| 11 | Impresión base (`core/print`) | Transportes `epos-lan` y `webusb`, página de prueba | 🧱 | 3 | P2 | H1 |
| 12 | Toma y envío de pedidos (`orders` + `mesero`) | Carrito, modificadores, borrador persistente, rondas, folio, cancelar ítem | Flujo (pasos 3–4) | 8, 9 | P1 | H2 |
| 13 | Tiempo real (`realtime`) | Socket.IO, salas, `seq`, reconexión | 🧱 | 4 | P2 | H2 |
| 14 | Comanda impresa (`print/documents`) | Normal, ADICIONAL, cancelación | Flujo (paso 4) | 11, 12 | P2 | H2 |
| 15 | Cocina (`kitchen` + `cocina`) | Cola FIFO, aceptar, listo, recall, sonido, colores | Flujo (pasos 5–8) | 12, 13 | P2 | H2 |
| 16 | Entrega y aviso al mesero (`orders` + `mesero`) | Aviso "listo" con vibración, marcar entregado, tres tiempos | Flujo (paso 9) | 15 | P1 | H2 |
| 17 | Cuentas (`billing`, parte de sala) | Crear cuentas, mover ítems, separar unidades de una línea, pre-cuenta | Flujo (paso 10) | 12 | P1 | H2 |
| 18 | Turno de caja (`cash`) | Abrir turno con fondo fijo o variable, retiros, depósitos | Flujo (paso 1)¹ | 4 | P1 | H3 |
| 19 | Cobro (`billing` + `caja`) | Descuentos (el gerente los activa y fija los límites) con 🔑, propina sugerida y su reparto configurable, pagos mixtos, cambio, recibo, liberar mesa, NIT/CF; cobro también desde el celular del mesero | Flujo (pasos 11–12) | 17, 18 | P1 | H3 |
| 20 | Corte y reapertura (`cash`, `billing`) | Corte a ciegas, conteo por denominación configurable, diferencia, reporte impreso, corte provisional sin conexión; reabrir cuenta pagada en efectivo desde cualquier turno del día con `REVERSO_REAPERTURA` (no hay anulaciones) | Flujo (pasos 13–14) | 19 | P1 | H3 |
| 21 | Administración completa (`admin`) | Usuarios, roles, dispositivos, impresoras y rutas, métodos de pago, motivos, tickets | Configuración | 4, 6, 11 | P2 | H3 |
| 22 | Recetas y costeo (`recipes`) | Insumos, recetas, costo teórico, precio sugerido, margen | Gestión | 8 | P2 | H3 |
| 23 | **Sin internet completo** (`sync` + `core/offline`) | Folios temporales, regla "a cargo", `sync/push`/`pull`, conflictos, impresión local, QR entre dispositivos (pre-cuenta y comanda, doc 09 §6.5) | 🚀 | 7, 12–20 | P1 | H4 |
| 24 | Dashboard y reportes (`reports` + `reportes`) | Vistas `semantic`, métricas, dashboard del día, reportes del MVP, CSV/XLSX | Gestión | 19, 22 | P2 | H4 |
| 25 | **Operación** (`scripts/`) | `desplegar.sh`, respaldos diarios + copia externa, restauración probada, `monitor.sh` + Telegram | 🚀 | 10 | P1 | H4 |
| 26 | Chatbot (`ai`) | Fase 2 | F2 | 24 | P2 | F2 |

¹ El turno es el paso 1 del flujo, pero se construye aquí: se pueden abrir mesas y mandar pedidos sin turno, y solo hace falta para cobrar en efectivo (doc 05 paso 1).

### 4.3 Lista corta de no negociables
**Antes de cualquier pantalla de negocio:** 1 Cimientos del backend · 2 Cimientos compartidos · 3 Cimientos del frontend · 4 Login y permisos · 5 Bitácora · 6 Configuración y licencia · 7 Outbox e idempotencia.
**Antes de instalar en el restaurante:** 10 Staging · 23 Sin internet · 25 Respaldos y monitoreo, además de HTTPS, firewall y un secreto JWT por cliente (RNF-003 a RNF-007).

## 5. Trabajo por hito

### Ahora — Fase 0 (sin código de producto)

| Persona 1 (Pablito) | Persona 2 (Deniscito) |
|---|---|
| Revisar con RENGO el kit de hardware (PA-021, doc 06 §7) | Comprar o conseguir prestada una impresora Epson con ePOS LAN y hacer la **prueba de impresión** desde Android e iPhone |
| Crear el VPS en EE. UU. (PA-022 resuelta) | Confirmar en la Semana 0 el esquema Prisma en varios archivos (ADR-012 aprobado) |
| Bocetos de mesero y caja | Bocetos de KDS y admin (PA-048 a PA-050 resueltas: solo cambia `primary`, sin modo oscuro); 5 temas aprobados (doc 18 §8.4) |

### H1 — Base (4 semanas)

| Persona 1 (Pablito) | Persona 2 (Deniscito) |
|---|---|
| `floor`: zonas, mesas, ocupaciones (índice único), unir, trasladar, transferir | `auth`: emparejamiento, login, PIN, JWT, permisos, 🔑 (**semanas 1–2, lo necesita P1**) |
| `mesero`: mapa/lista de mesas, abrir mesa, para llevar | `catalog` + `admin`: menú, modificadores, combos, imágenes |
| `core/offline`: Dexie, outbox (toda acción pasa por ella desde el primer día) | `config` + `admin`: restaurante, sucursal, licencia y módulos, mesas y zonas (pantalla de configuración) |
| `scripts/nuevo-cliente.sh`, plantillas de Caddy y pm2, servidor de staging | `core/print`: transportes `epos-lan` y `webusb`, página de prueba; `audit` |

**Integración H1:** en staging, emparejar el celular, iniciar sesión, configurar el menú real y abrir mesas. PR-023, PR-024, PR-100, PR-303, PR-400, PR-402, PR-403, PR-500. **Al cerrar H1:** revisar los supuestos SC con "Revisar en H1" (doc 16 §2b).

### H2 — Servicio (4 semanas)

| Persona 1 (Pablito) | Persona 2 (Deniscito) |
|---|---|
| `orders`: toma de pedido (modificadores, combos, notas, borrador), envío con folio e idempotencia, cancelar ítem, entregar | `kitchen` + `cocina`: cola FIFO, aceptar, listo (pedido e ítem), recall, sonido, colores por tiempo |
| `billing` (parte de sala): crear cuentas y mover ítems | `realtime`: Socket.IO, salas, `seq`, reconexión con `lastSeq` |
| `mesero`: aviso "listo" con vibración, marcar entregado | `print/documents`: comanda normal, ADICIONAL y de cancelación |

**Integración H2:** servicio completo con conexión, de abrir la mesa a entregar. PR-002 a PR-009, PR-013, PR-015, PR-101, PR-103, PR-104, PR-108. **Al cerrar H2:** revisar los supuestos SC con "Revisar en H2" (doc 16 §2b).

> **Demo de H2 (2026-11-23, Deniscito):** aprobada salvo los arreglos de abajo, que se hacen **antes** de seguir con H3. Deniscito autorizó empezar H3 sin esperar más y avanzar también las tareas de Pablito de H3 (regla 8 y §3.1).
>
> **Arreglos pendientes de la demo de H2 (en este orden):**
> 1. ✅ ~~**Pedido sin conexión invisible en la mesa:** al enviar un pedido sin conexión, la pantalla de la mesa no lo muestra. Debe aparecer en "Pedidos" con su estado "Sin enviar" (copia local en el caché de `ordersKey`, como la mesa local de `mesero/api/local-occupancy.ts`), y reemplazarse por el del servidor al sincronizar.~~ **Hecho 2026-11-23** (`toLocalOrder` en `mesero/hooks/order-draft.ts`).
> 2. ✅ ~~**No se ve el contador de "pendientes":** revisar `frontend/src/app/AppShell.tsx` (cuenta de la outbox junto al indicador de conexión): en la prueba de Deniscito no aparecía. Que se vea siempre que haya acciones sin enviar, también en celular.~~ **Hecho 2026-11-23:** franja "N acciones sin enviar" bajo la barra de arriba (`AppShell.tsx`).
> 3. ✅ ~~**No se pueden subir imágenes** (ni pegando ni eligiendo archivo) en productos ni en el logo. Revisar cómo lo hace el proyecto **DENGO-POS** (carpeta `c:\denis\DENGO-POS`, una arriba de este repo) en productos y corregir `core/ui/ImagePicker.tsx`, `core/ui/image.ts`, la subida (`apiFetch` con FormData) y las rutas `POST /api/products/:id/image` y `POST /api/config/logo`. Probarlo en el navegador.~~ **Hecho 2026-11-23:** la subida sí funcionaba, pero el editor mostraba la copia vieja del producto y Ctrl+V solo servía con el recuadro enfocado. Como en DENGO-POS: Ctrl+V en toda la pantalla, imágenes copiadas como HTML, vista previa inmediata, error visible y vista previa del logo actual. Probado: elegir archivo y pegar, en producto y logo.
> 4. ✅ ~~**Sonido del KDS:** hoy suena cada 30 s mientras haya pedidos sin aceptar y molesta. Cambiar a: (a) **pedido nuevo → suena una vez**; (b) **recordatorio configurable** (cada cuánto, desde administración; por defecto más espaciado, ej. 2 min) que suena **una sola vez** por recordatorio y con el sonido del **estado más crítico** que haya; (c) **un sonido distinto por estado** (nuevo, por vencer, atrasado). Va con la configuración de umbrales y sonido del KDS en admin (SC-54, `client_settings.kds_thresholds` y `kds_sound`).~~ **Hecho 2026-11-23:** tres sonidos (nuevo, por vencer, atrasado); pedido nuevo suena una vez; recordatorio configurable (por defecto cada 2 min, antes 30 s) que suena una vez con lo más crítico; umbrales, recordatorio y volumen en Configuración › Restaurante › Cocina (KDS), que el KDS lee de `/api/config/public`.
>
> Confirmado en la demo: el aviso "Listo para entregar" se queda hasta marcar entregado (Docs/05 paso 8), aunque se toque para ir a la mesa.

### H3 — Cobro y caja (3 semanas)

| Persona 1 (Pablito) | Persona 2 (Deniscito) |
|---|---|
| `billing` + `caja`: descuentos configurables y 🔑, propina sugerida con reparto, pagos mixtos, cambio, cobro del mesero, reapertura de cuentas en efectivo | `admin`: usuarios, roles, dispositivos, impresoras y rutas de impresión, métodos de pago, motivos, tickets |
| `cash` + `caja`: turnos (abrir solo en línea), retiros/depósitos, corte (a ciegas; provisional sin conexión) | `recipes` + `admin`: insumos, unidades, recetas, costeo, productos afectados |
| Impresos: pre-cuenta, recibo, corte, movimientos; cajón | `print`: transporte `qz` si la caja es Windows |
| NIT/CF en la cuenta y el recibo (sin FEL, PA-002) | |

**Integración H3:** PR-001 completo, PR-010 a PR-012, PR-014, PR-016 a PR-019, PR-102, PR-107. **Al cerrar H3:** revisar los supuestos SC con "Revisar en H3" (doc 16 §2b).

> ✅ **H3 aprobado por Deniscito (2026-11-23)** tras la demo, con tres arreglos ya hechos: menú de Administración lateral y plegable (doc 18 §5.4b), cobro en efectivo escribiendo lo recibido sin botones de billetes, tarjeta/transferencia sin pasar de lo que falta (PR-011) y foto al crear un producto. Los supuestos SC con "Revisar en H3" (doc 16 §2b) quedan por revisar con RENGO; no bloquean H4. **Sigue H4.**

### H4 — Sin internet y reportes (4 semanas)

| Persona 1 (Pablito) | Persona 2 (Deniscito) |
|---|---|
| `sync` + `core/offline`: `sync/push` y `sync/pull`, folios temporales, regla "a cargo", conflictos y su pantalla en `admin` (P2 da el lugar en el menú), QR de pre-cuenta y formato del QR (`core/offline/qr`, doc 09 §6.5), `QR_SIN_ORIGEN`, registro de cortes | `reports` + `reportes`: vistas `semantic`, métricas, dashboard, reportes del MVP, CSV/XLSX |
| `scripts/`: `desplegar.sh`, `respaldo.sh`, `restaurar-cliente.sh`, `monitor.sh` | KDS sin conexión: banner, "LLEGÓ TARDE", impresión local de la comanda desde el celular, "Mostrar a cocina" y "Escanear comanda" (cámara o lector 2D, etiqueta "POR QR") |

> 🟢 **#24 Dashboard y reportes hecho (Deniscito, 2026-11-30):** vistas `semantic`, dashboard del día, los 24 reportes del MVP con CSV y Excel, y el área `/reportes`. RPT-060 a 062 (conflictos, cortes de conexión, capturas en papel) se agregan con #23, porque leen sus tablas. Sigue: #25 Operación (reasignado), KDS sin conexión y #23.
>
> 🟢 **#25 Operación hecho (Deniscito para Pablito, 2026-11-30):** ver §3.1. Falta probar `desplegar.sh` y la restauración real en el servidor de staging. Sigue: KDS sin conexión y #23.
>
> 🟡 **Diseño conjunto KDS sin conexión + #23 propuesto (Deniscito, 2026-11-30):** como Mise es una PWA, los dispositivos no pueden hablar por Bluetooth ni por la red local; sin internet se pasan la comanda, la pre-cuenta y (si se aprueba) la mesa por **QR** (doc 09 §6.5, PA-059). El formato del QR (`core/offline/qr`) es común: lo hace quien empiece primero y el otro lo usa.
>
> 🟢 **KDS sin conexión + parte de #23 hechos (Deniscito, aprobado con Pablito, 2026-11-30):** ver §3.1. Probado de punta a punta en el navegador con tres dispositivos (mesero sin conexión → cocina por QR → pre-cuenta cobrada en caja por QR → al volver la conexión todo se une sin duplicar). **Hecho después (2026-11-30):** corte provisional sin conexión (PA-042) con retiros y depósitos por la outbox, `MESA_DOBLE`, la captura de contingencia en papel con RPT-062 (SC-72) y la 🔑 sin conexión con `pin_cache` (SC-73). **Falta de #23:** `sync/push` y `sync/pull` por lotes (hoy cada acción va a su ruta con `Idempotency-Key`), cambio de usuario por PIN sin conexión, y el pase de mesa por QR (PA-059, uso 3).

> 🟢 **Ingreso sin emparejar (Deniscito, 2026-12-06, SC-74):** se quitó el código de emparejamiento. Se entra con usuario + contraseña o usuario + PIN en cualquier equipo; lo que ve cada quien sale de su rol (Configuración › Usuarios). Probado en el navegador: admin con contraseña → Administración, mesera con PIN → Mesero, cajero con PIN → Caja, PIN malo → "Usuario o PIN incorrectos".

> 🟢 **H4 terminado en código (Deniscito, 2026-12-06):** #23 completo (lotes, `sync/pull`, cambio de usuario por PIN sin conexión; pase de mesa fuera del MVP), #25 probado en staging simulado (76/76), arreglo de las fechas corridas por la zona del servidor (las pruebas que fallaban de noche), seed de QA con 30 días (`seed:demo`), rediseño de UX/UI del POS (doc 18 §6c), los 70 supuestos SC revisados y PA-057/058/059 resueltas, plan de pruebas para QA (doc 14 §0 y §10) y manual de usuario (doc 20). `pnpm verify`: 611 pruebas en verde. **Falta para cerrar H4 formalmente:** la demo conjunta con Pablito y PR-200 a PR-220 con 2–3 equipos reales (en el navegador ya se probó mesero → cocina → caja y la sincronización por lotes).

**Integración H4:** PR-200 a PR-220 con 2–3 dispositivos reales, PR-020 a PR-022, PR-026, PR-302, PR-502 a PR-506. **Al cerrar H4:** revisar los supuestos SC con "Revisar en H4" (doc 16 §2b).

### H5 — Staging, pruebas y UAT (3 semanas)

> **Desde el 2026-12-17 todo H5 es de Deniscito** (PA-062). Antes de H5 entran el plan de precios en la licencia (doc 21, RF-257 a RF-259), FEL (doc 22) y el asistente de IA (doc 10), que eran de F2 y F3.

> **Asistente de IA hecho (2026-12-17, Deniscito con Claude):** `backend/src/modules/ai` (preguntar, consultas recientes, repetir sin gastar, saldo y costo), migración `ai_queries`, permisos del rol `_ro` (`99_permisos_ro.sql`), pestaña Asistente en Reportes y tarjeta de saldo en Administración › Restaurante. Pruebas con un proveedor falso. **Pendiente para H5:** correr las 10 preguntas del doc 10 §10 con el modelo real y la llave de DENGO (PR-014k), revisar SC-81 a SC-87 y probar el rol `_ro` en staging (`probar-staging-docker.sh`).

> 🟡 **Avance H5 (2026-12-17): E2E y carga automatizados** (doc 14 §11). `pnpm e2e` (Playwright) levanta su propio backend con la base `mise_e2e` y cubre entrar con contraseña y PIN, servicio completo con 3 equipos (mesero → cocina → caja: modificadores, KDS, listo, dividir, efectivo con vuelto, tarjeta con referencia, factura FEL a CF y a NIT, corte que cuadra), sin internet sin duplicados (escritorio y celular emulado), crear producto, bloqueo por plan Básico y reportes con CSV: 19 pasan y 4 saltadas (equipo real y SC-103). La carga con k6 (`tests/load/servicio.js`, 30 dispositivos) corre con Docker: con 30 dispositivos 5 min cumple RNF-020, RNF-021 y RNF-023 (servicio p95 210 ms, lecturas 187 ms, enviar → KDS 0.94 s, 0 errores) después de arreglar el N+1 de "Pagadas hoy" que encontró. E2E encontró y arregló la pantalla de cuentas que se caía al abrirla (hook de FEL después de un `return`); SC-103 y SC-104 también quedaron arreglados con su prueba (2026-12-17, noche). Seguridad (doc 14 §6) automatizada: PR-400 y PR-402 a PR-408 pasan en `pnpm verify` (668 pruebas) y `pnpm secrets:scan` no encuentra secretos. **Falta en H5:** WebKit, toxiproxy (PR-201, PR-213), conflictos de dos equipos sin internet, PR-300 de 1 h y PR-301 en el staging real, PR-401 (puertos) en el servidor real, impresión en 58 y 80 mm con la impresora real y la UAT.

Antes de UAT se revisan los supuestos SC que sigan ⏳ (doc 16 §2b). P1: E2E de sala y caja, pruebas sin internet. P2: E2E de cocina y admin, carga (k6), seguridad, impresión en 58 y 80 mm. Juntos: instalación en el restaurante, capacitación y operación en paralelo con papel (doc 14 §9).

## 6. Riesgos del reparto

| Riesgo | Mitigación |
|---|---|
| Toda la Semana 0 depende de una sola persona (P2) | Orden fijo de los entregables (1 → 5); P1 revisa cada uno al terminarlo para no frenar; si P2 se atrasa, P1 toma el CI (entregable 2) |
| P1 depende del login y el menú de P2 al inicio | P2 los hace primero; P1 empieza con el menú de `templates/restaurante-basico` y un usuario de desarrollo |
| P1 tiene la parte más difícil (sin internet) | Diseño conjunto de 1 día al iniciar H4; si P1 se atrasa, P2 toma `scripts/` |
| Las dos personas editan la tabla `orders` | Dueño único (P1); P2 pide los campos de cocina por contrato (§3 regla 2) |
| Conflictos de migraciones al integrar | Regla 4 de §3 |
| Una persona no está disponible | Cada hito deja la documentación de sus módulos al día |
