# 09 — Especificación del modo sin internet

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** No se escribe ninguna línea de código hasta que esta documentación esté terminada y aprobada. La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

## 1. Objetivo y limitación principal

**Objetivo:** que un corte de internet no detenga el servicio ni haga perder pedidos o pagos.

**No hay servidor local en el restaurante.** El servidor está en Hetzner. Por eso, **sin internet los dispositivos no se ven entre sí**: el KDS no recibe las órdenes nuevas, los otros meseros no ven lo que hizo uno, y la caja no ve los ítems agregados por los meseros después del corte. Lo único que se pasan sin red es lo que una persona muestra en un **código QR** y otra escanea (§6.5). La estrategia es de **mitigación en capas**, no de operación normal:

```mermaid
flowchart LR
    A[1. Redundancia de conexión<br/>dual WAN 4G / hotspot] --> B[2. PWA offline-first<br/>IndexedDB + outbox<br/>+ pases por QR]
    B --> C[3. Impresión local directa<br/>comanda en papel]
    C --> D[4. Procedimiento del personal<br/>+ formato en papel]
```

Si la capa 1 funciona (el caso esperado), el personal ni se entera del corte. Las capas 2–4 cubren lo que la capa 1 no.

## 2. Capa 1 — Redundancia de conexión (primera línea de defensa)

| Opción | Descripción | Costo aprox. | Recomendación |
|---|---|---|---|
| Router dual WAN con failover automático | Fibra/cable como principal + módem 4G/LTE USB o por Ethernet como respaldo. Cambia en segundos sin intervención. | Router Q 800–2 000 + plan de datos | **Recomendado** para todo cliente |
| Router 4G con SIM como segunda WAN | Igual al anterior, con SIM integrada | Similar | Alternativa |
| Hotspot de celular de contingencia | Un celular del restaurante con datos, con la **misma SSID y contraseña** de la red principal configurada como red de respaldo en todos los dispositivos | Plan de datos | Mínimo aceptable si no hay dual WAN |

**Requisito crítico:** la impresora de cocina (LAN) y los dispositivos deben seguir en la **misma red local** aunque cambie la salida a internet. Con dual WAN esto ocurre solo. Con un hotspot de celular **no**: si los dispositivos se pasan al hotspot, dejan de ver la impresora LAN que sigue en el router principal (un celular no puede estar en dos redes Wi-Fi a la vez). La alternativa es conectar el hotspot **al router** como WAN (USB tethering o modo "Wi-Fi como WAN", si el router lo admite). Por eso **se recomienda dual WAN**.

### Requisitos mínimos de red y Wi-Fi
| Requisito | Valor |
|---|---|
| Ancho de banda | ≥ 10 Mbps bajada, ≥ 2 Mbps subida por sucursal |
| Latencia al VPS (Hetzner) | < 250 ms. El VPS va en **EE. UU.** (PA-022), lo que deja ~60–90 ms desde Guatemala (en Europa serían ~150–200 ms) |
| Wi-Fi | 5 GHz para dispositivos + 2.4 GHz para impresoras si lo requieren; cobertura en cocina, salón, terraza y caja (≥ −67 dBm) |
| IP de impresoras | **Fija** (reservada por DHCP en el router) |
| Aislamiento de clientes Wi-Fi | **Desactivado** en la red del personal (si no, los celulares no ven la impresora) |
| Red de invitados | Separada de la red del personal |
| UPS | Router, módem 4G e impresora de cocina con UPS ≥ 30 min |

## 3. Capa 2 — PWA offline-first

### 3.1 Qué se guarda en cada dispositivo (IndexedDB con Dexie)
| Almacén | Contenido | Se actualiza |
|---|---|---|
| `settings` | Configuración pública, regionales, plantillas de ticket, políticas offline | Al cambiar `settingsVersion` |
| `menu` | Categorías, productos (sin imágenes), modificadores, combos, estado agotado | `menu.changed` / `menu.product_status` |
| `images` | Caché del service worker (Workbox, `CacheFirst`, máx. 300 imágenes) | Al verlas |
| `floor` | Zonas, mesas, estado | Tiempo real |
| `occupancies`, `orders`, `items`, `bills`, `payments` | **Todas las ocupaciones abiertas de la sucursal** con su detalle (no solo las propias) | Tiempo real + `sync/pull` |
| `users_min` | Usuarios activos de la sucursal (id, nombre, roles) | `bootstrap` |
| `pin_cache` | Hash argon2id de PIN de usuarios con permisos de autorización (solo en dispositivos de caja/gerente) | `bootstrap` |
| `outbox` | Operaciones pendientes | Local |
| `folio_counter` | Último folio temporal del dispositivo | Local |
| `conn_log` | Registro de cortes | Local |
| `print_jobs` | Últimos 50 impresos (para reimprimir sin servidor) | Local |

Se solicita `navigator.storage.persist()` para que el navegador no borre los datos. Al iniciar sesión en un dispositivo nuevo se exige conexión para descargar el `bootstrap`.

### 3.2 Service worker
- `vite-plugin-pwa` con `generateSW`; *precache* de todos los archivos con hash.
- `index.html` con `NetworkFirst` (timeout 3 s) y respaldo en caché.
- Actualización: al detectar versión nueva se muestra "Nueva versión disponible"; **no** se actualiza mientras haya operaciones en la outbox o un pedido en borrador.
- La API (`/api/*`) no se cachea en el service worker; los datos van por IndexedDB.

### 3.3 Identificadores
Cada dispositivo genera ULID para ocupaciones, pedidos, ítems, cuentas, pagos, descuentos y movimientos. El servidor acepta el `id` del cliente (si ya existe con el mismo contenido → idempotente; si existe con otro contenido → `409`).

### 3.4 Detección de conexión
El estado no se basa solo en `navigator.onLine` (poco fiable):
- **En línea:** socket conectado **y** última petición o `GET /api/health` correcta en < 15 s.
- **Inestable:** socket desconectado pero peticiones REST funcionan, o latencia > 2 s.
- **Sin conexión:** 2 fallos seguidos de `/api/health` (timeout 4 s) o `navigator.onLine = false`.
- Mientras está sin conexión se reintenta `/api/health` cada 5 s (luego cada 15 s tras 2 min).
- **Implementado (H4):** `core/offline/connectivity.ts` con estas reglas; el indicador de la barra superior lo usa. Al abrir la app se dan 3 s para que conecte el tiempo real antes de revisar.

## 4. Outbox (cola de operaciones pendientes)

### 4.1 Estructura de una operación
```json
{
  "idempotencyKey": "01JD4K7Q...-op",       
  "seq": 128,                                
  "deviceId": "01JC...",
  "userId": "01JB...",
  "authorizedBy": null,
  "type": "order.send",
  "entityId": "01JD4K7P...",
  "payload": { "...": "..." },
  "clientCreatedAt": "2026-11-11T18:04:12.331Z",
  "clockOffsetMs": -1200,
  "attempts": 0,
  "status": "PENDING",
  "lastError": null
}
```

### 4.2 Reglas
1. **Toda** acción operativa pasa por la outbox, haya o no conexión (un solo camino de código). Con conexión se envía de inmediato.
2. Orden estricto por `seq` del dispositivo. Una operación con error de red bloquea las siguientes (se reintenta); una con error de negocio (`4xx` no recuperable) se marca `REJECTED`, se muestra al usuario y **no** bloquea las siguientes salvo que dependan de ella (mismo `entityId` o padre).
3. Reintentos con espera exponencial: 1 s, 2 s, 4 s… máx. 60 s, con variación aleatoria.
4. Envío en lotes de hasta 50 operaciones por `POST /api/sync/push`; el servidor procesa en orden y responde por operación (`APLICADA`, `DUPLICADA`, `CONFLICTO`, `RECHAZADA`).
5. Idempotencia en servidor: tabla `sync_operations` con `idempotency_key` como PK, registrada en la **misma transacción** que el efecto.
6. La hora del cliente se corrige con `clockOffsetMs` (calculado con `/api/time` en la última conexión). El servidor guarda `client_at` y usa la hora corregida para las marcas de tiempo de pedidos creados offline.
7. Al reconectar: (a) enviar la outbox completa, (b) `sync/pull` desde el último `seq`, (c) reconciliar el estado local.
8. Una outbox grande (ej. 500 operaciones tras 2 h) se envía en lotes con barra de progreso; la app sigue usable.

### 4.2.1 Estado en H1 (implementado)
- `frontend/src/core/offline`: la outbox vive en IndexedDB (Dexie, base `mise`, almacén `outbox`) y cumple las reglas 1, 2 y 3. Una acción rechazada marca también como rechazadas las siguientes con el mismo `entityId` (`DEPENDENCY_REJECTED`).
- Mientras no exista `sync/push` (H4), **cada acción se envía a su propia ruta REST con la cabecera `Idempotency-Key`**; el servidor la registra en `sync_operations` (doc 08 §1). Las reglas 4 a 8 llegan en H4 sin cambiar a quien encola.
- Se reintentan (bloquean la cola) la falta de red y las respuestas `401`, `402`, `408`, `426`, `429` y `5xx`; el resto de `4xx` es rechazo de negocio.
- Los módulos usan `runOperation`: devuelve `applied` con la respuesta del servidor o `queued` si el primer intento falló por la red (la pantalla avisa "la acción quedó guardada en este celular"). Las mutaciones de TanStack Query que encolan usan `networkMode: 'always'` (SC-39).
- 🔑: `401 PIN_INVALID` no se reintenta, y una acción rechazada mientras la pantalla esperaba sale de la cola para que el reintento con la autorización no quede como dependiente (SC-45).
- La barra superior muestra cuántas acciones están pendientes; el mapa de mesas lista las rechazadas con su motivo y "Entendido". Antes de cerrar la página con pendientes, el navegador pide confirmación (§9).

### 4.2.2 Lotes (H4, implementado 2026-12-06)
- Una acción sola sigue yendo a su ruta REST (respuesta inmediata). Cuando hay **varias listas** (por ejemplo al volver la conexión), la outbox las manda juntas, en orden, en lotes de hasta 50 por `POST /api/sync/push` (regla 4).
- El servidor aplica cada acción **por dentro** con la misma ruta, sesión, permisos, 🔑 e `Idempotency-Key` que tendría sola: no hay reglas duplicadas. Responde por acción `APLICADA`, `DUPLICADA` (ya estaba hecha), `RECHAZADA` (negocio) o `REINTENTAR` (sesión, licencia, servidor); en la primera `REINTENTAR` se detiene y lo que sigue vuelve `NO_PROCESADA` para enviarse después en el mismo orden.
- Cada acción lleva su `entityId`: si una del lote se rechaza, las siguientes sobre lo mismo vuelven `RECHAZADA` con `DEPENDENCY_REJECTED` sin aplicarse (regla 2).
- Abrir turno (`POST /shifts`) no entra por lote (PA-042).
- Regla 7: al volver la conexión, primero se vacía la outbox y después `GET /api/sync/pull?sinceSeq=` trae los eventos perdidos (los mismos que reenvía el socket, solo de las salas del dispositivo). Sirve cuando la API responde pero el socket todavía no conecta; los repetidos se descartan por `seq`, y si faltan eventos responde `resync` y la pantalla recarga todo.

### 4.3 Tipos de operaciones offline permitidas

| Operación | Offline | Notas |
|---|:-:|---|
| Abrir mesa / para llevar | ✅ | Queda a cargo del dispositivo |
| Agregar ítems y enviar a cocina | ✅ | Folio temporal + impresión local |
| Crear cuentas, mover ítems y separar unidades de una línea | ✅ | Solo en ocupaciones a cargo del dispositivo |
| Cancelar ítem enviado | ✅ con 🔑 local | Revalidado al sincronizar |
| Aplicar descuento | ✅ dentro del tope del rol; 🔑 local si lo supera | |
| Imprimir pre-cuenta | ✅ | Impresión local |
| Registrar pago (caja o mesero con `payment.register`, S-06) | ✅ | Solo en cuentas a cargo del dispositivo (ver §6.2) |
| Retiros/depósitos | ✅ | *H4: van por la outbox y se ven al momento en el turno; los motivos se cargan con conexión al mostrar la caja. Uno que pida 🔑 sin conexión se rechaza al sincronizar (todavía no hay PIN sin conexión, §7)* |
| Corte de caja | ✅ **provisional** (PA-042) | El turno queda `CERRADO_PROVISIONAL` con el esperado calculado con lo que conoce el dispositivo. Al sincronizar, el servidor recalcula el esperado con las operaciones de todos los dispositivos y cierra el turno (`CERRADO`). Si el esperado cambia, se crea el conflicto `CORTE_DIFERENTE` y el gerente lo revisa. El recibo de corte offline dice "PROVISIONAL — sin sincronizar". *Implementado (H4): el esperado del dispositivo = fondo + cobros en efectivo que ya veía + efectivo de pre-cuentas cobradas por QR sin subir + depósitos − retiros − reversos (también los guardados sin conexión). Sin conexión el comentario se pide si hay cualquier diferencia. Un cobro en efectivo por QR que sube después del corte se anota en ese turno, se recalcula y, si ya cuadra, el conflicto se resuelve solo* |
| Marcar entregado | ✅ | |
| KDS: aceptar/listo | ✅ sobre pedidos que ya tenía o que escaneó por QR | No recibe nuevos por sí solo (§6.5) |
| Mostrar o escanear un QR (comanda, pre-cuenta) | ✅ | §6.5 |
| Marcar agotado | ✅ local | Solo afecta ese dispositivo hasta sincronizar |

### 4.4 Operaciones bloqueadas sin conexión
| Operación | Motivo |
|---|---|
| Abrir turno de caja | PA-042: se puede cerrar la caja sin conexión pero no abrirla. Evita dos turnos abiertos en la misma caja |
| Reabrir cuenta pagada | Riesgo de fraude; afecta la caja (no existen anulaciones, PA-012) |
| Chatbot de IA | Requiere el LLM y el servidor |
| Reportes (salvo resumen local del dispositivo) | Datos incompletos |
| Cambios de configuración, usuarios, menú, precios | Deben propagarse a todos |
| Unir, trasladar o transferir ocupaciones que **no** están a cargo del dispositivo | No hay forma de avisar al dueño |
| Operar ocupaciones a cargo de otro dispositivo | Solo lectura (último estado conocido, marcado "desactualizado") |
| Iniciar sesión por primera vez en un dispositivo | Necesita `bootstrap` |
| Primer ingreso en un equipo nuevo (se registra solo, SC-74) | Necesita servidor |

## 5. Folios

| Situación | Formato | Ejemplo |
|---|---|---|
| Con conexión | `<prefijo sucursal>-<secuencia>` asignado por el servidor | `C-000123` |
| Sin conexión | `<prefijo dispositivo>-<secuencia local de 4 dígitos>` | `M3-0005` |
| Tras sincronizar | Se asigna el definitivo; se conservan ambos | `C-000131 (M3-0005)` |

- El prefijo del dispositivo (`offline_prefix`) se asigna cuando el equipo se registra solo en el primer ingreso (SC-74), con la letra del rol de quien entró, y es único (`M1…M9`, `C1`, `K1`). No cambia aunque después entre alguien de otro rol.
- La secuencia local no se reinicia (evita repetir folios temporales en el mismo día); después de 9999 vuelve a 0001.
- **Implementado (H4):** el folio temporal se asigna al enviar la ronda cuando el dispositivo está sin conexión (`core/offline/folio.ts`); el servidor guarda ambos y marca la ronda como `synced_late`. El KDS muestra "#C-000131 (M3-0005)".
- Los impresos offline muestran el folio temporal; KDS, pantallas y reportes muestran el definitivo con el temporal entre paréntesis.
- El folio definitivo se asigna en el orden en que **llegan** al servidor, no en el orden de creación; los reportes de tiempos usan las marcas de tiempo, no el folio.

## 6. Conflictos

### 6.1 Principio "a cargo"
- Toda ocupación tiene `owner_device_id` = dispositivo que la abrió o que la **tomó** por última vez estando en línea.
- Con conexión, cualquier dispositivo autorizado puede operar cualquier ocupación (y al hacerlo no cambia de dueño salvo acción "Tomar mesa").
- **Sin conexión, solo el dispositivo a cargo puede modificar la ocupación.** Los demás la ven en solo lectura. *(Implementado en H4: la ocupación trae `ownerDeviceId`; sin conexión, la mesa y sus cuentas de otro dispositivo muestran "esta mesa está a cargo de otro dispositivo" y no tienen acciones.)*
- Las operaciones solo **agregan** (agregar ítem, registrar pago, registrar cancelación como evento); nunca sobrescriben un estado completo. El servidor recalcula los totales.

### 6.2 Cobro en caja de una mesa a cargo de un mesero (sin conexión)
Caso común: la mesa la abrió el celular del mesero, pero se cobra en caja.
1. El mesero imprime la **pre-cuenta** desde su dispositivo (impresión local). La pre-cuenta offline incluye folio temporal, total y un **código QR** con `{occupancyId, billId, version, total, itemIds}`. **Entra en el MVP** (PA-044); el formato exacto se valida en F1.
2. En la caja, el cajero pulsa "Cobrar pre-cuenta" y escanea el QR (cámara) o ingresa folio y total. La caja **toma** la cuenta: crea localmente la cuenta con ese estado y la cobra.
3. Al sincronizar, el servidor compara el pago con el total real de la cuenta tras aplicar las operaciones del mesero:
   - Coincide → sin conflicto.
   - El mesero agregó ítems después de la pre-cuenta → los ítems nuevos se mueven a una cuenta nueva "Pendiente — conflicto" y se crea conflicto `ITEM_EN_CUENTA_PAGADA`.
   - Diferencia de monto → conflicto `DIFERENCIA_DE_PAGO`.

### 6.3 Reglas de resolución automática

| Conflicto | Detección | Resolución automática | Revisión del gerente |
|---|---|---|---|
| Misma operación enviada dos veces | `idempotency_key` repetida | Se ignora la segunda (`DUPLICADA`) | No |
| Dos dispositivos abren la misma mesa offline | Mesa ya OCUPADA y la apertura trae `openedOffline` (se abrió sin conexión) | La segunda ocupación se guarda como **ocupación sin mesa** ("Mesa 5-B"), con sus pedidos; en el mapa sale en "Mesas sin asignar" | Sí (`MESA_DOBLE`): unir o trasladar |
| Dos pagos para la misma cuenta | Σ pagos > total | Se aplica el primero que llega; los siguientes quedan `EN_CONFLICTO` | Sí: revertir (devolver dinero) o mantener como propina/sobrante |
| Cancelación de ítem en cuenta ya pagada | Ítem en cuenta `PAGADA` | Se registra la cancelación como **solicitud**, no se aplica | Sí: reabrir la cuenta y recobrar (solo si se pagó en efectivo), o descartar |
| Ítem agregado a cuenta ya pagada | Cuenta `PAGADA` | Se mueve a cuenta nueva "Pendiente — conflicto" | Sí: cobrar o cancelar |
| Producto agotado/desactivado mientras estaba offline | Estado del producto | Se acepta el pedido (ya se preparó con la comanda en papel) y se marca | Informativo |
| Precio cambiado durante el corte | Precio actual ≠ precio enviado | Se respeta el precio con que se vendió (snapshot) | Informativo |
| Descuento/cancelación con 🔑 offline cuyo autorizador perdió el permiso o fue desactivado | Revalidación | Se aplica y se marca | Sí |
| Corte provisional con esperado distinto al recalculado | Recalculo del servidor al sincronizar | El turno se cierra con el esperado del servidor; se guardan ambos valores (`CORTE_DIFERENTE`) | Sí |
| Pago en efectivo sin turno abierto (ej. cobrado por un mesero o después de un corte provisional) | Validación | Se asocia al turno abierto de la caja principal (PA-052), que el celular conoce desde su última sincronización; si ese turno ya se cerró, se asocia al siguiente turno abierto de la caja principal y se crea conflicto | Sí |
| Dispositivo revocado envía operaciones | `device.revoked` | Se rechazan todas | Sí (lista de operaciones rechazadas) |
| Copia por QR cuyo original no llega en 24 h (§6.5) | El KDS o la caja la manda a `POST /api/sync/qr-orphans` | Nada | Sí (`QR_SIN_ORIGEN`): capturar con los datos de la copia o descartar |
| Pre-cuenta cobrada por QR con ítems agregados después (§6.2) | Ítems de la cuenta que no venían en el QR | Pasan a una cuenta nueva "Pendiente — conflicto" y se cobra lo de la pre-cuenta | Sí (`ITEM_EN_CUENTA_PAGADA`): cobrar o cancelar esa cuenta |
| Pre-cuenta cobrada por QR por otro monto | Lo cobrado ≠ total de la cuenta | Se registra el cobro como se hizo | Sí (`DIFERENCIA_DE_PAGO`) |
| Pre-cuenta cobrada por QR en una cuenta que ya estaba pagada | Cuenta `PAGADA` | Nada (el cobro queda en el conflicto) | Sí (`PAGO_DUPLICADO`): devolver o anotar como sobrante |
| *(Fase 2, solo si se hace el uso 3 de §6.5)* El dispositivo que pasó una mesa por QR la siguió modificando | `seq` posterior al `occupancy.handoff` | Se aplican los cambios del que la recibió; los del otro quedan en espera | Sí (`PASE_DOBLE`) |

### 6.4 Pantalla de revisión de conflictos (gerente)
> **Implementado (H4, 2026-11-30):** Administración › **Conflictos** (`/admin/conflictos`, permiso `sync.resolve_conflicts`), con insignia del número abierto en el menú. Pestañas "Por revisar" y "Resueltos"; cada conflicto trae una frase de qué pasó y una sugerencia. Resolver pide escribir qué se hizo y elegir "Marcar revisado" (`ACEPTADO`) o "Descartar"; no cambia datos solo: el gerente cobra, devuelve o captura desde las pantallas de siempre. Queda en la bitácora (`sync.conflict_resolved`).

- Ruta: Administración › Sincronización › Conflictos. Insignia con el número de conflictos abiertos en la barra del gerente y de la caja.
- Por cada conflicto: tipo, mesa/folio, dispositivos involucrados, usuarios, horas (cliente y servidor), monto afectado y acciones posibles.
- Acciones: **Aceptar** (mantener), **Revertir** (revertir el pago duplicado o cancelar el ítem, con motivo), **Corregir** (mover ítems, unir ocupaciones), **Descartar** (con nota).
- Toda resolución queda en la bitácora.
- El corte de caja de un turno con conflictos abiertos que afecten efectivo muestra advertencia y pide confirmación del gerente.

### 6.5 Traspaso por QR entre dispositivos (sin red entre ellos)

> **Aprobado (2026-11-30) e implementado en H4** (diseño conjunto de "KDS sin conexión" y #23; PA-059). Usos 1 y 2; el uso 3 (pasar la mesa) **queda fuera del MVP** (SC-78, 2026-12-06).

**Por qué QR y no Bluetooth ni red local.** Mise es una PWA: el navegador solo se conecta *a* un aparato Bluetooth (impresora, lector), no deja que dos celulares se conecten entre sí, y Safari en iPhone y iPad no tiene Web Bluetooth. Una red local entre dispositivos necesitaría un servidor en el restaurante (descartado, ADR-005). La cámara funciona en todos los dispositivos y no toca la impresión (ADR-003: diálogo del sistema).

**Principio.** El QR lleva una **copia** con los mismos ULID que generó el dispositivo de origen (ADR-006). Quien la recibe la guarda en su IndexedDB (almacén `qrCopies`) y **no la sube al servidor**: lo que sube es lo que él hizo con ella, y solo cuando el original ya llegó. Así no hay dos versiones del mismo pedido. Escanear dos veces el mismo QR no hace nada. **El QR no cambia quién tiene la mesa a cargo** (§6.1).

| Uso | Origen muestra | Destino escanea | Qué hace el destino | Cuándo sube y qué |
|---|---|---|---|---|
| **1. Comanda → cocina** | Mesero o caja, al enviar sin conexión: el diálogo "Ronda N para cocina" se abre solo, y la ronda "Sin enviar" tiene el botón **Mostrar a cocina**. La comanda impresa lleva el mismo QR al pie | KDS: **Escanear comanda** (en el aviso rojo de sin conexión y en la barra) | El pedido entra con la etiqueta **"POR QR: aún no llega del servidor"**, el folio temporal y el sonido de pedido nuevo. Cocina lo acepta, marca ítems o el pedido listo, y eso se guarda en la copia | Cuando el original aparece en la cola del servidor, el KDS envía lo que hizo (aceptar, ítems listos, listo) por su outbox y borra la copia. Si en el servidor ya va más adelante, no envía nada de eso |
| **2. Pre-cuenta → caja** (§6.2) | Mesero, al imprimir la pre-cuenta sin conexión: el diálogo "Pre-cuenta de … para caja" y el QR al pie del papel | Caja: **Cobrar pre-cuenta** (sección "Pre-cuentas por QR", con turno abierto) | Muestra los ítems y el total, se elige el método (efectivo con cambio, o referencia), se imprime un recibo "SIN CONEXIÓN" y el cobro queda "Por subir" | Cuando la cuenta **y todos los ítems de la pre-cuenta** están en el servidor, envía `POST /api/bills/:id/pay` con `fromQr`. Si los ítems no han llegado, espera (el servidor también lo rechaza con `QR_ITEMS_PENDING`); si no, cerraría la cuenta sin ellos |
| **3. Pasar la mesa a otro dispositivo** | — | — | **Fuera del MVP** (SC-78): se reevalúa en Fase 2 | — |

**Contenido del QR** (`frontend/src/core/offline/qr`, contrato en `shared/contracts/sync`).
- Texto `MISE1:<tipo>:<grupo>:<parte>/<total>:<datos>`. `tipo`: `K` comanda, `P` pre-cuenta. `grupo`: 4 caracteres al azar para no mezclar partes de dos QR.
- `datos` (de todas las partes juntas): base45 de *versión de la llave (1 byte) + firma (8 bytes) + deflate-raw(JSON)*. Todo el texto cabe en el modo alfanumérico del QR.
- Lleva sucursal, dispositivo de origen, hora y, por línea, id, cantidad, **nombre**, modificadores y nota (la comanda) o nombre, detalle y total de la línea (la pre-cuenta). Los nombres viajan porque el KDS no tiene el menú. Una ronda de una línea ocupa ~580 caracteres; uno de 10 líneas cabe en un QR.
- **Firma:** HMAC-SHA-256 (8 bytes) con la llave de la sucursal. No se guarda: el servidor la deriva de `JWT_SECRET`, la sucursal y `branches.offline_key_version`, y la entrega en `GET /api/sync/offline-key` (la actual y la anterior). Dar de baja un dispositivo sube la versión. El dispositivo la pide al abrir, al entrar, al volver la conexión y cada hora, y la guarda en IndexedDB. Un QR con otra llave se rechaza: "Este código no es de un dispositivo de la sucursal". Uno de hace más de 12 h pide confirmación.

**Tamaño.** Más de 900 caracteres van en varias partes (hasta 9): en pantalla el QR las va pasando cada 0.7 s y el lector las junta en cualquier orden ("Leídas 2 de 3 partes"); en papel salen todas, una debajo de otra.

**Lectura.** `BarcodeDetector` donde exista (Chrome en Android); si no, jsQR, que va con la app. También sirve un **lector 2D USB o Bluetooth** (funciona como teclado): se lee en el campo "Con lector de QR". Se empareja con el sistema operativo, así que no compite con la impresora. Mientras se muestra un QR, la pantalla no se apaga (Wake Lock, si el navegador lo permite).

**Sin original.** Si a las **24 h** el original no llegó (celular perdido, apagado o reiniciado), el KDS o la caja manda la copia a `POST /api/sync/qr-orphans`: el servidor crea el conflicto `QR_SIN_ORIGEN` (una sola vez) con la copia completa, y el KDS la quita de la pantalla. Si el original sí llegó, responde `arrived` y sigue el camino normal.

**Qué no hace.** No sincroniza todo entre dispositivos: cada QR es un pase puntual que alguien hace a propósito. Los otros meseros siguen sin ver lo que hizo uno (§8). El KDS solo recibe lo que se le muestra.

## 7. Autenticación sin conexión
- Un usuario que ya inició sesión en el dispositivo sigue con su sesión (el JWT vencido se ignora offline; se refresca al reconectar). Si el refresh falla al volver (usuario desactivado/dispositivo revocado), sus operaciones offline **se aplican** pero se marcan y se genera aviso.
- Cambio de usuario por PIN offline: se valida contra `pin_cache` (hash argon2id, mismos parámetros que el servidor). Solo existe en dispositivos de caja/gerente.
- Autorización 🔑 offline: igual, contra `pin_cache`; el servidor revalida el permiso del autorizador al sincronizar.
- Bloqueo por intentos fallidos también offline (contador local).
- *Implementado (H4, 🔑): la caja y los equipos de administración descargan `GET /api/auth/pin-cache` al iniciar sesión, cada hora y al volver la conexión, y lo guardan en IndexedDB. Sin conexión, antes de guardar una acción en la outbox se mira el permiso de su ruta (el mismo `authorize(...)` del servidor); si quien usa el dispositivo no lo tiene, se abre la ventana 🔑 con quienes pueden autorizarlo según lo guardado, el PIN se valida en el dispositivo (argon2id; 5 fallos → 15 min) y la acción se guarda con `{ authorization }`. Al sincronizar, el servidor valida otra vez PIN y permiso; si ya no valen, la acción se rechaza y queda en la lista de pendientes. Un celular de mesero no guarda PIN: sin conexión le dice que lo autorice en la caja. Lo que pide 🔑 por otra regla (descuento sobre el tope del rol, mesa de otro mesero) no se detecta sin conexión y se resuelve al sincronizar. El cambio de usuario por PIN sin conexión también está (abajo).*
- *Implementado (H4, 2026-12-06, SC-75): **cambio de usuario por PIN sin conexión.** En la caja o administración, "Salir" y entrar con usuario + PIN: sin conexión se valida contra el `pin_cache` y la sesión queda provisional hasta volver la conexión, cuando se pide al servidor sola. El equipo guarda la sesión de cada quien que entró, y cada acción pendiente se envía a nombre de quien la hizo (los lotes no mezclan personas). En un celular de mesero no aplica (no guarda PIN). Probado en el navegador: Carlos en caja → sin internet → entra María con PIN 2222 → al volver, María queda con sesión real.*

## 8. Qué funciona y qué no, por dispositivo

| Función | Celular de mesero | Caja | KDS | Impresora de cocina (LAN) |
|---|---|---|---|---|
| Ver menú y mesas | ✅ (último estado) | ✅ | — | — |
| Abrir mesas y tomar pedidos | ✅ | ✅ | — | — |
| Enviar a cocina | ✅ folio temporal | ✅ | — | — |
| Comanda en cocina | 🖨️ Imprime directo (ePOS LAN; o BT/USB en Android) | 🖨️ Directo | 📷 Solo los que escanea por QR (§6.5) | ✅ Imprime si la red local sigue arriba |
| Ver pedidos de otros meseros | ❌ | ❌ (salvo pre-cuentas escaneadas) | ❌ (salvo comandas escaneadas) | — |
| Pasar comanda, pre-cuenta o mesa por QR | ✅ muestra | ✅ muestra y escanea | ✅ escanea comandas | — |
| Aviso de "pedido listo" | ❌ (cocina avisa en voz/campana) | ❌ | ✅ Solo pedidos que ya tenía | — |
| Pre-cuenta | ✅ impresión local | ✅ | — | — |
| Cobrar | ✅ si tiene permiso y la cuenta es suya | ✅ cuentas propias o tomadas por QR/folio | — | — |
| Recibo | ✅ local | ✅ local | — | — |
| Abrir turno de caja | — | ❌ | — | — |
| Corte de caja | — | ✅ provisional | — | — |
| Reabrir cuentas pagadas | ❌ | ❌ | — | — |
| Chatbot / reportes | ❌ | ❌ (solo resumen local del dispositivo) | — | — |

**iPhone/iPad:** solo imprimen sin internet si la impresora es **ePOS LAN** (Safari no soporta WebUSB ni Web Bluetooth). Si no, el mesero con iPhone escribe la comanda en papel (§10) o pide a la caja que la envíe.

## 9. Interfaz

| Elemento | Comportamiento |
|---|---|
| Indicador de conexión | Barra superior: 🟢 En línea · 🟡 Inestable · 🔴 Sin conexión. Siempre visible |
| Pendientes | "3 pendientes" junto al indicador; al tocarlo, lista de operaciones con estado |
| Banner sin conexión | "Sin internet: los pedidos se imprimen aquí y se envían al volver la conexión. Cocina no los verá en pantalla." |
| Ocupaciones de otros | Marca "Desactualizado desde 18:04" y solo lectura |
| Botones bloqueados | Deshabilitados con texto "Requiere conexión" |
| Al cerrar con pendientes | `beforeunload`: "Hay operaciones sin sincronizar. Si cierras, se enviarán cuando vuelvas a abrir la app en este dispositivo." |
| Al volver la conexión | Toast "Conexión restablecida — sincronizando 12 operaciones" y luego "Sincronizado" o "2 conflictos para revisión" |
| KDS sin conexión | Banner rojo grande: "SIN CONEXIÓN — usar comandas impresas o escanear el QR del mesero" + botón "Escanear comanda" + sonido de alerta una vez |
| Pedidos recibidos por QR | Etiqueta "POR QR" y folio temporal hasta que llega el original del servidor |
| Envío a cocina sin conexión | Tras enviar, el mesero ve "Mostrar a cocina" (QR a pantalla completa, con brillo al máximo si el navegador lo permite) |
| Pedidos sincronizados tarde | En el KDS entran con etiqueta "LLEGÓ TARDE: ya salió impreso" y **sin** sonido de nuevo pedido. *(H4: todavía no es configurable ni muestra la hora de impresión.)* |

## 10. Procedimiento de contingencia del personal

### 10.1 Cuando se va el internet (y el 4G no entra)
| Rol | Qué hace |
|---|---|
| Gerente / encargado | Confirma el corte (indicador rojo en varios dispositivos), avisa al personal, revisa que la impresora de cocina siga imprimiendo, llama al proveedor de internet. Si el corte dura > 15 min, decide pasar a papel. |
| Mesero | Sigue tomando pedidos **en su dispositivo** y cobra sus cuentas si tiene permiso. Verifica que salga la comanda en cocina. Atiende solo **sus** mesas. Para mesas de otro mesero, se las pasa al dueño. Si cocina tiene KDS, le muestra el QR del pedido (§6.5). Avisa a cocina en voz alta los pedidos urgentes. |
| Cocina | Trabaja con las **comandas impresas** en orden de llegada; con KDS, escanea el QR que le muestra el mesero (o el de la comanda impresa). Las pega en el riel. Avisa "listo" con campana/voz. Al volver la conexión, en el KDS marca como listos los pedidos ya despachados. |
| Cajero | Cobra solo cuentas propias o pre-cuentas tomadas (QR/folio). Anota en el formato de papel cualquier cobro que no pueda registrar. Si termina su turno sin conexión, puede hacer un **corte provisional**; **no** puede abrir un turno nuevo ni reabrir cuentas hasta que vuelva la conexión. |

### 10.2 Si además falla el dispositivo (o la impresora)
Se usa el **formato de respaldo en papel** (talonario prenumerado por sucursal, impreso por RENGO a partir de la plantilla):

```
┌──────────────────────────────────────────┐
│ MISE · COMANDA DE CONTINGENCIA   Nº 0001 │
│ Fecha: ___/___/____  Hora: ____:____     │
│ Mesa: ______  Para llevar: [ ]           │
│ Mesero: ______________  Comensales: ___  │
├──────┬───────────────────────────┬───────┤
│ Cant │ Producto / modificadores  │ Precio│
├──────┼───────────────────────────┼───────┤
│      │                           │       │
│      │                           │       │
│      │                           │       │
├──────┴───────────────────────────┴───────┤
│ Notas: _________________________________ │
│ Pagado: [ ] Efectivo [ ] Tarjeta [ ] Otro│
│ Total Q ________  Ref.: ________________ │
│ Ingresado al sistema por: ____ Hora: ___ │
└──────────────────────────────────────────┘
(Original: cocina · Copia: caja)
```

Al volver el sistema, el cajero o gerente **captura** cada comanda de papel en el sistema con la opción "Captura de contingencia" (marca `source = PAPER`, número del talonario y hora real) para que entren en reportes y caja. El reporte RPT-062 lista las capturas de contingencia.

*Implementado (H4): en Caja › "Capturar comanda de papel" (con conexión y turno abierto; `payment.register` + `table.view_all`, o sea cajero, gerente o administrador). Se escribe el Nº, la fecha y hora, mesa o para llevar, mesero, comensales, los productos (los modificadores van en la nota; se acepta aunque el producto esté agotado hoy) y el pago anotado. Queda una ocupación sin mesa "Mesa 4 · papel Nº 12" con la hora del papel; el pedido entra `ENTREGADO` con `source = PAPER` y no llega a cocina; el cobro cuenta en ventas con la hora del papel y el efectivo va al turno abierto de la caja que captura. Si el papel no dice que se cobró, queda en "Por cobrar". Un número ya capturado se rechaza (`PAPER_ALREADY_CAPTURED`); no se aceptan horas futuras ni de hace más de 30 días.*

### 10.3 Al volver la conexión
1. No cerrar la app; esperar a que el contador de pendientes llegue a 0.
2. Gerente revisa **Conflictos**.
3. Cocina pone al día el KDS (marcar listos/entregados).
4. Capturar comandas de papel si las hubo.
5. Hacer el corte de caja después de los pasos anteriores. Si ya se hizo un corte provisional, revisar que el servidor lo haya cerrado y atender el conflicto `CORTE_DIFERENTE` si aparece.

## 11. Impresión local como contingencia
Ver [11-impresion.md](11-impresion.md) y ADR-003. Regla: **imprime el dispositivo que origina el documento** por su ruta directa; el flujo es el mismo con o sin internet. Si el dispositivo no tiene ruta directa (ej. iPhone sin impresora ePOS), sin internet **no** puede imprimir y se muestra: "No se pudo imprimir la comanda: dicta el pedido a cocina o usa el formato de papel".

## 12. Registro de fallos de conexión
- Cada transición de estado de conexión se guarda en `conn_log` local: inicio, fin, duración, tipo de red (`navigator.connection.effectiveType` cuando exista), máximo de operaciones pendientes, número de impresiones locales.
- Al reconectar se envía a `POST /api/sync/connectivity-logs`. Etiqueta de log `[SYNC]`.
- Reporte RPT-061 "Cortes de conexión por dispositivo y sucursal".
- **Implementado (H4):** `core/offline/connection-log.ts` guarda inicio, fin, máximo de acciones pendientes y tipo de red; al volver la conexión los sube (hasta 100 por envío; reenviar no duplica). Todavía no cuenta las impresiones locales.

## 13. Pruebas
Escenarios detallados en [14-plan-de-pruebas.md](14-plan-de-pruebas.md#4-pruebas-de-falla-de-red): corte durante la toma de pedido, durante el envío a cocina (petición enviada sin respuesta), durante el pago, reconexión con 500+ operaciones, dos dispositivos operando la misma mesa, reloj del dispositivo desfasado, cierre de la app con pendientes, actualización de la PWA con pendientes.
