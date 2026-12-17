# 22 — Facturación electrónica FEL

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

> **Estado: aprobado por Deniscito (PA-061, 2026-12-17).** FEL entra al alcance y se hace **igual que en DENGO-POS** (`C:/denis/DENGO-POS/dengo-backend/src/lib/fel`, `docs/fel/README.md`): integración directa con el certificador **Digifact**, sin RPA. Reemplaza lo que decían PA-002 y PA-003 sobre FEL e IVA. Se vende en el plan **Pro con facturación** (doc 21 §9).

**Contenido:** [1. Qué hace](#1-qué-hace) · [2. Decisiones](#2-decisiones) · [3. Configuración](#3-configuración) · [4. Modelo de datos](#4-modelo-de-datos) · [5. Flujos](#5-flujos) · [6. API](#6-api) · [7. Pantallas e impresos](#7-pantallas-e-impresos) · [8. Reglas SAT que aplica el sistema](#8-reglas-sat-que-aplica-el-sistema) · [9. Pruebas](#9-pruebas) · [10. Requisitos](#10-requisitos-rf-280-a-rf-289)

---

## 1. Qué hace

- Al cobrar, quien cobra marca **"Factura"** y escribe NIT, CUI o deja **CF** (consumidor final). Con NIT, el nombre se busca en la SAT a través del certificador.
- El servidor arma el DTE con los ítems de la cuenta, lo manda al certificador y el recibo sale como **factura certificada** (serie, número, autorización y QR de la SAT).
- Si el certificador no responde o el equipo está sin internet, la factura sale **en contingencia** con su **número de acceso** y se certifica sola después, dentro del plazo de la SAT (5 días).
- Al **reabrir** una cuenta ya facturada, la factura se **anula** sola; al volver a cobrarla sale una factura nueva.
- En Administración › Facturas se ven todas las facturas, se reintentan, se anulan, se refacturan con otro NIT, se hacen **notas de crédito** (contribuyente general) y se descarga el PDF.
- El plan trae un **bolsón anual de 2,000 facturas** (doc 21). Al agotarse, la cuenta se cobra igual y la factura queda "Sin facturas disponibles" hasta que DENGO amplíe el bolsón.

## 2. Decisiones

| # | Decisión | Por qué |
|---|---|---|
| F-1 | Se copia la biblioteca de DENGO-POS (`backend/src/modules/fel/lib/`: tipos, configuración, proveedor Digifact y simulador, armado del DTE, reglas SAT, lectura del XML, PDF, enlace firmado, NIT) casi sin cambios | Ya está probada contra Digifact (muestras aprobadas, docs/fel de DENGO-POS). Mantenerlas iguales permite pasar arreglos de un lado a otro |
| F-2 | Una factura por **cuenta pagada**, guardada en la tabla nueva `invoices` (no en columnas de `bills`) | Una cuenta puede reabrirse y facturarse otra vez; cada intento es una fila con su historia |
| F-3 | La **propina no va en la factura** | Es voluntaria y no es parte de la venta. La factura suma lo consumido menos descuentos; el recibo sigue mostrando la propina aparte |
| F-4 | Un emisor (NIT) por cliente, en el `.env` del cliente. Cada sucursal es un establecimiento SAT (`branches.fel_establishment_code`; sin valor, `DIGIFACT_ESTABLISHMENT`) | Así lo hace DENGO-POS. Varios NIT en un cliente (DIGIFACT_2_*…) queda para después |
| F-5 | La certificación es **síncrona al cobrar** (con tiempo máximo `FEL_TIMEOUT_MS`) y, si falla por red, sigue en segundo plano cada `FEL_RETRY_MINUTES` | El recibo sale ya certificado en el caso normal; una falla del certificador nunca impide cobrar |
| F-6 | Contingencia: el número de acceso lo genera el **servidor** cuando no llega al certificador, o el **dispositivo** si cobró sin internet (va en el cobro por la outbox) | SAT 4.1 y anexo 5.4; igual que DENGO-POS |
| F-7 | CF permitido hasta **Q 2,499.99** (`FEL_CF_MAX_TOTAL`); desde Q 2,500 se exige NIT o CUI | Regla SAT. A diferencia de la caja de DENGO-POS, en un restaurante se factura mucho a CF |
| F-8 | Pequeño contribuyente (FPEQ, frase 3:1): sin desglose de IVA y **sin notas de crédito**; las devoluciones se hacen anulando | Regla SAT 2.5.1 |
| F-9 | El **bolsón** cuenta los DTE certificados (facturas y notas de crédito, anuladas incluidas) desde el último aniversario de `license.fel_year_start` | Cada DTE certificado le cuesta a DENGO, aunque luego se anule |
| F-10 | Credenciales: DENGO da de alta al restaurante en Digifact, escribe las claves en el `.env` del cliente y reinicia su proceso. El restaurante **no** trata con el certificador (doc 21 §9) | Decisión comercial (PA-061) |

## 3. Configuración

En el `.env` de cada cliente (doc 13 §2.1). Mismos nombres que DENGO-POS:

| Clave | Valor |
|---|---|
| `FEL_PROVIDER` | `none` (sin FEL), `mock` (simulador para pruebas y demos) o `digifact` |
| `DIGIFACT_ENV` | `test` o `production` |
| `DIGIFACT_NIT`, `DIGIFACT_USER`, `DIGIFACT_PASSWORD` | Usuario de la API que da Digifact para ese NIT |
| `DIGIFACT_SELLER_NAME` | Razón social como está en la SAT (si falta, se consulta por NIT) |
| `DIGIFACT_ESTABLISHMENT` | Código de establecimiento SAT por defecto (1) |
| `DIGIFACT_AFILIACION` | `GEN` (contribuyente general) o `PEQ` (pequeño contribuyente) |
| `DIGIFACT_FRASES` | Frases del RTU, `tipo:escenario` separadas por coma (`1:1`; en PEQ `3:1`) |
| `FEL_DOC_TYPE` | `FACT` o `FPEQ` |
| `FEL_ALLOW_CF` | `true` |
| `FEL_CF_MAX_TOTAL` | `2500` |
| `FEL_TIMEOUT_MS`, `FEL_RETRY_MINUTES`, `FEL_MAX_ATTEMPTS` | `30000`, `5`, `5` |

Además, el plan: `license.modules.fel = true`, `license.limits.felInvoicesPerYear` y `license.fel_year_start` (`licencia.sh --plan PRO_FEL`, doc 13). Sin el módulo, la casilla "Factura" no aparece y la API responde `MODULE_DISABLED`. Sin `FEL_PROVIDER`, las facturas quedan pendientes con el aviso "La facturación no está configurada".

## 4. Modelo de datos

Migración aditiva `fel_invoices`:

**`invoices`**
| Columna | Tipo | Nota |
|---|---|---|
| id | uuid | |
| bill_id | uuid | Cuenta que se factura |
| branch_id | uuid | Establecimiento |
| doc_type | text | `FACT`, `FPEQ` o `NCRE` |
| parent_invoice_id | uuid null | Nota de crédito: factura que corrige |
| status | text | `PENDING`, `CERTIFIED`, `FAILED`, `VOIDED` |
| internal_ref | text único | Referencia interna que va al certificador (`<folio>` o `<folio>-2` al refacturar; `NC-<n>` en notas) y evita duplicados |
| receiver_kind / receiver_id / receiver_name / receiver_email | text | `NIT`, `CUI` o `CF` |
| total / tax_total | numeric(12,2) | Sin propina |
| lines | jsonb | Lo que se mandó (descripción, cantidad, precio, descuento) |
| reason | text null | Motivo de la nota de crédito |
| issued_at | timestamptz | Fecha de emisión (la del cobro o la de contingencia) |
| access_number | varchar(9) único null | Número de acceso de contingencia |
| contingency_reason | text null | Por qué salió en contingencia |
| contingency_notified_at | timestamptz null | Cuándo se presentó el aviso de contingencia a la SAT |
| uuid / serie / number | text null | Autorización SAT |
| certified_at | timestamptz null | |
| issuer_nit / issuer_name / establishment_code | text | Quién la emitió |
| environment | text | `mock`, `stage` o `production` |
| attempts / last_attempt_at / error | | Reintentos y último error |
| voided_at / void_reason / void_error | | Anulación |
| created_by / created_at | | |

**`invoice_xml`**: `uuid` (PK), `xml`, `created_at`. La SAT exige guardar el DTE 4 años.

**`branches.fel_establishment_code`** (int null). **`license.fel_year_start`** (date null).

**`bills.requires_invoice`** (bool): la cuenta se pidió con factura.

## 5. Flujos

### 5.1 Al cobrar
1. `POST /api/bills/:id/pay` con `invoice: { receiverId, receiverName, email? }` y, si el dispositivo cobró sin internet, `contingency: { accessNumber, issuedAt }`.
2. En la misma transacción del cobro se crea la fila `invoices` en `PENDING` con la referencia interna = folio del recibo.
3. Después del cobro, el servidor certifica:
   - **Bien** → `CERTIFIED`, guarda el XML y el recibo sale como factura.
   - **Sin respuesta del certificador** → número de acceso, `PENDING` (contingencia) y se reintenta solo.
   - **Tiempo agotado** → `FAILED` con "Revisa en Digifact si se certificó"; no se reintenta solo para no duplicar (la referencia interna con `VALIDAR` evita duplicados si se reintenta a mano).
   - **Rechazo SAT** → `FAILED` con el mensaje.
   - **Bolsón agotado** → `FAILED` con "Sin facturas disponibles".
4. La respuesta del cobro trae el bloque `invoice` para imprimir.

### 5.2 Sin internet
El dispositivo genera el número de acceso (9 dígitos), imprime el recibo **"DOCUMENTO EN CONTINGENCIA"** y manda el cobro por la outbox. Al llegar, el servidor certifica con ese número y la fecha original. Si pasan más de 5 días, queda `FAILED` (plazo vencido).

### 5.3 Reapertura
Reabrir una cuenta pagada (RF-069) con factura `CERTIFIED` la anula en el certificador con el motivo "Reapertura de la cuenta" (`VOIDED`). Si la anulación falla, queda el error para reintentar desde Facturas. Una factura `PENDING` se marca `VOIDED` sin enviarla.

### 5.4 Reintentos
Cada `FEL_RETRY_MINUTES` el servidor reintenta las `PENDING`: las de contingencia hasta el plazo SAT; las demás hasta `FEL_MAX_ATTEMPTS`. Al certificarse una, manda enseguida las demás pendientes.

### 5.5 Administración › Facturas
Lista con filtros (fecha, estado), y por factura: PDF, reintentar, anular (motivo), refacturar con otro NIT (anula y emite una nueva con referencia `<folio>-2`), nota de crédito por ítems o monto (solo GEN), y el panel de **contingencias** con los periodos para el aviso a la SAT ("Copiar datos del aviso" y "Marcar como presentado"). Arriba: estado de la conexión ("Probar conexión"), ambiente y **bolsón usado / total**.

## 6. API

| Método | Ruta | Permiso | Qué hace |
|---|---|---|---|
| GET | `/api/fel/status` | `fel.manage` | Proveedor, ambiente, emisor (sin claves), bolsón usado/total, conteo de pendientes y errores |
| POST | `/api/fel/test` | `fel.manage` | Prueba el usuario contra el certificador (login y consulta del propio NIT) |
| GET | `/api/fel/receipt-info` | sesión | Datos del emisor para imprimir sin conexión (nombre, NIT, establecimiento, frases, tipo) |
| GET | `/api/fel/tax-id/:kind/:id` | `payment.register` | Valida el NIT (módulo 11) o el CUI (13 dígitos) y busca el nombre |
| GET | `/api/fel/invoices` | `fel.manage` | Lista con filtros `from`, `to`, `status` |
| POST | `/api/fel/invoices/:id/certify` | `fel.manage` | Reintento manual |
| POST | `/api/fel/invoices/:id/void` | `fel.manage` | Anular con motivo |
| POST | `/api/fel/invoices/:id/reissue` | `fel.manage` | Anular y emitir otra con otro receptor |
| POST | `/api/fel/invoices/:id/credit-note` | `fel.manage` | Nota de crédito: `{ reason, items: [{ orderItemId, quantity }] }` o `{ reason, amount }` |
| GET | `/api/fel/contingencies` | `fel.manage` | Periodos de contingencia por sucursal |
| POST | `/api/fel/contingencies/notified` | `fel.manage` | Marca un periodo como presentado |
| GET | `/api/fel/doc/:uuid.pdf?k=` | Público con firma | PDF propio (tamaño carta, con el logo del restaurante); `&original=1` da el del certificador |

Todas piden `license.modules.fel` (salvo el PDF, que ya está firmado). Nuevo permiso **`fel.manage`** ("Administrar facturas"), en la plantilla solo para Administrador y Gerente.

## 7. Pantallas e impresos

- **Cobro** (mesero y caja): casilla **Factura** (marcada si la cuenta trae NIT), campo NIT/CUI con botón **Buscar**, nombre y correo opcional. Sin el módulo `fel` no aparece.
- **Recibo impreso** con factura certificada: emisor (razón social, NIT, establecimiento), tipo de documento, serie, número, autorización, fecha de certificación, receptor, detalle, total, IVA incluido, frases, datos del certificador y QR del verificador SAT (ePOS, ESC/POS y diálogo del sistema).
- **En contingencia**: "DOCUMENTO EN CONTINGENCIA", número de acceso, fecha de emisión, emisor, receptor, detalle, total y el pie "Emisión en contingencia, obtenga su DTE certificado en el sitio www.sat.gob.gt/fel", con QR de contingencia.
- **No certificada** (falla o bolsón agotado): el recibo normal con la leyenda "Factura pendiente de certificar".
- **Administración › Facturas** (`/admin/facturas`, permiso `fel.manage`, candado si el plan no trae `fel`).

## 8. Reglas SAT que aplica el sistema

De DENGO-POS (`docs/fel/README.md` y "Reglas y validaciones FEL" v2.2):
- Precios con IVA incluido; IVA por línea = neto − neto ÷ 1.12 con 6 decimales; los totales son la suma de las líneas.
- Los descuentos (de ítem y de cuenta) se reparten por línea al centavo; el sobrante va a la línea más grande. La suma da exactamente lo cobrado sin propina.
- Cantidades enteras (las fraccionarias se facturan como una línea).
- CF solo por debajo de Q 2,500; un número de 13 dígitos sin letra es CUI.
- Fecha de emisión como máximo 5 días antes de la certificación.
- Anulación hasta el fin del mes siguiente al de emisión.
- PEQ sin notas de crédito.
- Nombres de personas del RTU "AP1,AP2,,NOM1,NOM2" se imprimen "AP1 AP2, NOM1 NOM2".

## 9. Pruebas

- Unitarias de la biblioteca (armado del DTE, descuentos, IVA, CF, CUI, PEQ, NIT módulo 11, número de acceso, total en letras).
- De la API con el simulador (`FEL_PROVIDER=mock`): factura al cobrar, rechazo ("RECHAZAR" en el nombre), certificador caído ("SIN CONEXION": contingencia y reintento), cobro sin internet con número de acceso, reapertura que anula, refacturar, nota de crédito y su límite, bolsón agotado, módulo apagado, PDF con y sin firma válida.
- Contra el ambiente de pruebas de Digifact: el script de DENGO-POS `scripts/fel-digifact-live.ts` sirve como referencia; en Mise se prueba en staging con `DIGIFACT_ENV=test` antes del primer cliente.

## 10. Requisitos (RF-280 a RF-289)

| ID | Requisito | Criterio de aceptación |
|---|---|---|
| RF-280 | Factura FEL al cobrar, con NIT, CUI o CF | La respuesta del cobro trae la factura certificada y el recibo la imprime con serie, número, autorización y QR |
| RF-281 | Búsqueda del nombre por NIT y validación del NIT y el CUI | NIT con dígito verificador malo → "El NIT no es válido"; CUI con otra cantidad de dígitos → "El CUI tiene 13 dígitos" |
| RF-282 | Contingencia (servidor sin certificador o dispositivo sin internet) con número de acceso y certificación posterior dentro de 5 días | El recibo dice "DOCUMENTO EN CONTINGENCIA"; al volver el certificador queda `CERTIFIED` con el mismo número de acceso |
| RF-283 | Reintentos automáticos de las pendientes | Una factura pendiente por red se certifica sola en ≤ `FEL_RETRY_MINUTES` después de que vuelve el certificador |
| RF-284 | Anulación al reabrir y anulación manual con motivo | La factura queda `VOIDED`; si el certificador falla, queda el error y se puede reintentar |
| RF-285 | Refacturar con otro receptor | La factura original queda anulada y la nueva certificada con referencia `<folio>-2` |
| RF-286 | Notas de crédito por ítems o monto (solo contribuyente general) | No se puede acreditar más de lo facturado; PEQ responde "El pequeño contribuyente no emite notas de crédito" |
| RF-287 | Bolsón anual de facturas (RF-259) | Con el bolsón agotado la factura queda `FAILED` "Sin facturas disponibles" y la cuenta sí se cobra |
| RF-288 | PDF de la factura con enlace firmado | Sin la firma correcta responde 404 |
| RF-289 | Aviso de contingencias | La pantalla agrupa los documentos en contingencia por sucursal y periodo y permite marcarlos como presentados |
