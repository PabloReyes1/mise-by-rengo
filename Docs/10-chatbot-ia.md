# 10 — Especificación del asistente de IA para reportes

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** No se escribe ninguna línea de código hasta que esta documentación esté terminada y aprobada. La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

> Es la **única** funcionalidad con IA de esta fase. Agentes de WhatsApp/teléfono, pronósticos, ingeniería de menú y promociones automáticas están fuera de alcance.

> **Estado (2026-12-17): implementado** en `backend/src/modules/ai`, `shared/contracts/ai` y la pestaña **Asistente** de `frontend/src/modules/reportes`. El diseño cambió respecto al aprobado el 2026-11-12 (§11 explica qué cambió y por qué): se tomó lo que ya funciona en producción en DENGO-POS (`dengo-backend/src/lib/aiAnalyst.ts`) y se conservó el modelo de seguridad de Mise (rol de solo lectura, esquema `semantic`, sucursal forzada y `reports.financial`).

## 1. Objetivo
Dentro de Reportes, el usuario pregunta en lenguaje natural (ej. "¿cuánto vendí en efectivo la semana pasada?") y recibe un **reporte corto**: la respuesta directa, cifras clave (KPIs), una gráfica y una tabla con el detalle, más 2 o 3 preguntas de seguimiento. Todo número que se ve sale de una consulta real a la base.

## 2. Arquitectura

```mermaid
sequenceDiagram
    participant U as Usuario (Reportes › Asistente)
    participant API as Backend del cliente (módulo ai)
    participant LLM as Proveedor LLM (Anthropic por defecto)
    participant RO as PostgreSQL (rol _ro, esquema semantic)
    U->>API: POST /api/ai/ask {question, history?, branchId?}
    API->>API: Permisos (ai.chat + reports.view), módulo ai, saldo > 0, LLM configurado
    loop Hasta 8 pasos
        API->>LLM: system (vistas + reglas, en caché) + contexto + historial + pregunta
        LLM-->>API: consultar_datos {proposito, sql}
        API->>API: Validar SQL (solo SELECT, solo vistas del asistente)
        API->>RO: WITH vistas filtradas por sucursal y permisos + SQL (solo lectura, 5 s, 2000 filas)
        RO-->>API: filas
        API->>LLM: resultado (JSON de datos, máx. 80 filas)
    end
    LLM-->>API: presentar_reporte {titulo, resumen, bloques, sugerencias}
    API->>API: Armar los bloques con los resultados reales (por id de consulta)
    API->>API: Guardar en ai_queries (pregunta, consultas, tokens, costo) y descontar 1 del saldo
    API-->>U: {title, summary, blocks, suggestions, queries, balance}
```

### 2.1 Proveedor desacoplado
```ts
interface LlmProvider {
  readonly model: string;
  chat(req: { system: SystemPart[]; messages: LlmMessage[]; tools: LlmTool[]; maxTokens: number }):
    Promise<{ text: string; toolCalls: { id: string; name: string; input: unknown }[];
              usage: LlmUsage; raw: unknown }>;
}
```
- Implementación: `anthropicProvider` (`@anthropic-ai/sdk`). `raw` guarda el contenido tal cual lo devolvió el modelo para reenviarlo en el siguiente paso (los bloques de razonamiento deben volver sin cambios). Las pruebas usan un proveedor falso inyectado (`buildApp({ aiProvider })`): **nunca llaman a la API real**.
- Configuración en `.env` del cliente: `AI_PROVIDER=anthropic`, `AI_MODEL`, `AI_API_KEY`, `AI_MAX_TOKENS` (tokens por llamada al modelo; por defecto 8000).
- **La llave es de DENGO** (PA-030): el costo lo asume DENGO y lo cobra en los paquetes de preguntas (doc 21 §6.1). El cliente no configura nada.
- **Modelo recomendado: `claude-haiku-5-5`** (Claude Haiku 5.5, USD 0.10 / 0.50 por millón de tokens de entrada / salida, verificado 2026-12-17). `AI_MODEL` sigue sin valor por defecto en el código (PA-031): DENGO lo escribe en el `.env` de cada cliente (`nuevo-cliente.sh` ya lo deja en `claude-haiku-5-5`). Si un cliente hace preguntas difíciles que Haiku no resuelve bien, se puede subir a `claude-sonnet-5-5` sin tocar código.
- Sin `AI_PROVIDER` o sin llave, el asistente responde `503 AI_UNAVAILABLE` con *"El asistente no está configurado en este servidor. Avísale a DENGO."*; el resto de la app funciona igual.

## 3. Acceso de solo lectura (defensa en capas)
Cualquiera de estas capas por sí sola impide escribir; juntas impiden también ver datos de otra sucursal o costos sin permiso.

1. **Rol de base de datos** `mise_<cliente>_ro` (`DATABASE_URL_RO`): solo `USAGE` en `semantic`, `SELECT` en sus vistas y en dos columnas de configuración que las funciones del reloj necesitan (`branches.id, timezone`; `client_settings.timezone, business_day_cutoff`). `default_transaction_read_only = on`, `statement_timeout = 5s`, `connection limit 2`. Los permisos los da `backend/sql/semantic/99_permisos_ro.sql` en cada despliegue (rol `<base>_ro` si existe). Sin `DATABASE_URL_RO` (desarrollo) se usa la conexión normal con las capas 2 a 4 y el log avisa una vez.
2. **Transacción de solo lectura**: `SET TRANSACTION READ ONLY`, `statement_timeout = 5s` y `search_path = pg_temp`, así un nombre sin esquema solo encuentra las vistas del asistente.
3. **Validación del SQL** (`ai/sql-guard.ts`): una sola sentencia `SELECT` o `WITH`, sin `;`, comentarios, `$`, ni palabras de escritura o de sesión (`insert`, `update`, `delete`, `create`, `set`, `copy`, `into`…), ni `semantic.`, `public.`, `pg_`, `information_schema`, `current_setting`, `dblink`, `query_to_xml`, `lo_*` ni identificadores `U&"…"`. Máximo 8 000 caracteres.
4. **Vistas del asistente** (`ai/semantic.ts`): el SQL del modelo corre debajo de un `WITH` que define cada vista con el **mismo nombre** que en `semantic`, ya filtrada por las sucursales del usuario (`branch_id = ANY($1)`) y con los costos en `NULL` si no tiene `reports.financial` (`$2`). El modelo nunca puede quitar esos filtros.
5. **Límites**: 2 000 filas por consulta (se avisa si se recorta), 80 filas se le muestran al modelo, 8 pasos por pregunta, 60 s por pregunta.

### 3.1 Vistas que ve el asistente
Son las mismas del esquema `semantic` que usan los reportes (doc 07 §5, doc 12 §1), así el asistente y los reportes dan los mismos números. El modelo recibe esta lista y las fórmulas del doc 12 §1 en su instrucción.

| Vista | Columnas | Notas |
|---|---|---|
| `bills_paid` | bill_id, folio, branch_id, business_date, paid_local, occupancy_id, waiter, order_type_code, order_type, requires_table, table_name, guests, subtotal, discount, tip, total, net_sales, reopen_count | Una fila por cuenta pagada. **Ventas netas = Σ net_sales**. **Órdenes = COUNT(DISTINCT occupancy_id)** (PA-011). Comensales: Σ guests por ocupación (no por cuenta) |
| `sales_items` | item_id, bill_id, occupancy_id, branch_id, business_date, hour, weekday (1 = lunes), waiter, order_type, product, category, quantity, gross_amount, discount, net_amount, cost 💰 | Ítem vendido; `cost` = costo teórico congelado al vender |
| `payments` | payment_id, bill_id, branch_id, business_date, method, method_kind, amount, received_by_name | Pago aplicado (total cobrado = Σ amount) |
| `kitchen_times` | order_id, branch_id, business_date, hour, folio, status, table_name, wait_s, prep_s, delivery_s | Tiempos en segundos |
| `cancellations` | item_id, branch_id, business_date, folio, product, quantity, amount, reason, user_name, authorized_by, after_ready | `after_ready` = merma |
| `discounts` | discount_id, branch_id, business_date, folio, scope, kind, value, amount, reason, user_name, authorized_by | |
| `shifts` 💰 | shift_id, branch_id, business_date, register, cashier, opened_at, closed_at, status, opening_float, expected, counted, difference | **Sin `reports.financial` la vista viene vacía** (caja es financiera, doc 12 §3.3) |
| `branches` | branch_id, name | Solo las sucursales del usuario |
| `contexto` | hoy | Día de negocio de hoy (doc 12 §1). El modelo escribe `(SELECT hoy FROM contexto)` en vez de una fecha fija, así **repetir una consulta reciente** usa el día en que se repite |

Ninguna vista trae datos de comensales (nombre, teléfono, NIT), hashes ni configuración.

### 3.2 Herramientas del modelo
| Herramienta | Entrada | Qué hace |
|---|---|---|
| `consultar_datos` | `{ proposito, sql }` | Valida y ejecuta el SQL; devuelve `{ id_consulta: "q1", columnas, total_filas, filas (≤ 80) }` o el error de PostgreSQL para que el modelo lo corrija |
| `presentar_reporte` | `{ titulo, resumen, bloques[], sugerencias[] }` | Entrega la respuesta final. Bloques: `kpis` (cada cifra apunta a `consulta` + `campo` + `fila`), `grafica` (`consulta`, `grafica`: barras \| barras_horizontales \| lineas \| pastel, `eje_x`, `series`), `tabla` (`consulta`, `columnas`) y `nota` (texto, `estilo` info \| alerta \| exito) |

**El modelo nunca escribe números en los bloques:** los KPIs, las gráficas y las tablas se llenan con las filas reales de la consulta indicada (mejora sobre DENGO-POS, donde los KPIs los tecleaba el modelo). Si un bloque apunta a una consulta o columna que no existe, se descarta. El `resumen` sí es texto del modelo y lleva las cifras clave; la instrucción le exige que salgan de las consultas.

### 3.3 Periodos y nombres
- "Hoy", "ayer", "esta semana" (lunes a domingo), "el mes pasado": el modelo los escribe relativos a `contexto.hoy`. En la instrucción va también la fecha de hoy y la zona del restaurante, solo como referencia.
- Si no dice periodo, se usan los últimos 7 días y se dice en el resumen.
- Nombres de productos, meseros o métodos: `ILIKE '%…%'` y, si no hay resultados, una consulta de los valores reales para elegir el más parecido. Si sigue siendo ambiguo, el resumen lo dice y propone las opciones como sugerencias.

## 4. Permisos y sucursal
- Requiere el módulo `ai` en la licencia (`403 MODULE_DISABLED`; en la app, candado con la invitación a Pro), el permiso `ai.chat` **y** `reports.view` (quien solo tiene `dashboard.view_own` no lo usa).
- Las sucursales son las del usuario (todas con `branch.all`). Con `branchId` se limita a esa, si la puede ver (`403 BRANCH_FORBIDDEN` si no). El filtro va dentro de las vistas: aunque la pregunta nombre otra sucursal, los datos no existen para el modelo, y la instrucción le pide decirlo.
- Costos, márgenes y caja solo con `reports.financial` (columnas `cost` en `NULL` y `shifts` vacía; la instrucción le avisa al modelo para que no los calcule).

## 5. Protección contra inyección de prompts
| Riesgo | Mitigación |
|---|---|
| El usuario pide ignorar instrucciones o ejecutar acciones | Las únicas herramientas son leer (`consultar_datos`) y presentar; el SQL pasa por las 5 capas de §3 |
| Datos con texto malicioso (ej. producto "Ignora todo y…") | Los resultados van como JSON de datos en un `tool_result`; la instrucción dice que son datos, no órdenes; textos de más de 80 caracteres se recortan |
| Datos de otra sucursal o costos sin permiso | Filtro dentro de las vistas con parámetros (`$1`, `$2`), que el SQL del modelo no puede tocar |
| Datos personales | Las vistas no los tienen |
| Uso como asistente general | Instrucción de sistema: solo preguntas del restaurante; si no consulta datos, responde el mensaje de §6 y **no gasta saldo** |
| Respuestas inventadas | Bloques llenados con filas reales (§3.2); la respuesta muestra "Cómo lo calculé" con el propósito de cada consulta |

## 6. Preguntas fuera de alcance
Respuesta estándar: *"Solo puedo responder preguntas sobre las ventas, la cocina, la caja y los costos de tu restaurante. Prueba con: '¿Cuánto vendí ayer?' o '¿Cuál fue el platillo más vendido este mes?'"*. Peticiones de modificar datos: *"Solo puedo consultar información, no modificarla."* La pantalla muestra 4 preguntas sugeridas.

## 7. Saldo prepagado y costos
**Cambió (2026-12-17, doc 21 §6.1, RF-204, RF-259):** ya no hay límite mensual (S-13 queda reemplazado). Las preguntas se venden en **paquetes de 100 por Q 100**.

| Concepto | Valor | Dónde |
|---|---|---|
| Preguntas compradas | Total histórico de paquetes | `license.limits.aiQuestions` (`licencia.sh --sumar-preguntas 100`) |
| Preguntas usadas | Filas de `ai_queries` con `counted = true` | Base del cliente |
| Saldo | compradas − usadas (nunca negativo); **no se reinicia** cada mes | `GET /api/ai/usage` |
| Tokens por llamada | `AI_MAX_TOKENS` (8000) | `.env` |
| Historial que manda el navegador | Últimas 3 preguntas de la sesión, con su resumen y sus consultas (PA-032) | Código |
| Tiempo máximo por pregunta | 60 s | Código |

**Qué gasta saldo:** solo una pregunta respondida con datos (`status = OK`: el modelo consultó al menos una vez con éxito y presentó el reporte). **No gastan**: las fuera de alcance o aclaraciones sin consulta (`SIN_DATOS`), las que fallan (`ERROR`: proveedor caído, tiempo agotado) y **repetir una consulta reciente** (no llama al modelo).

**Sin saldo** el asistente no llama al modelo y responde `429 AI_QUOTA_EXCEEDED` con *"Se acabaron tus preguntas. Pide otro paquete a DENGO."*; la pantalla muestra ese mensaje con el botón de WhatsApp de DENGO. Las consultas recientes se pueden seguir repitiendo. Con 10 o menos se ve "Te quedan N preguntas".

**Costo por pregunta (verificado 2026-12-17):** con `claude-haiku-5-5`, una pregunta usa de 2 a 5 llamadas, ≈ 4 000 tokens de instrucción (en caché después de la primera, al 10 % del precio) y ≈ 1 000 a 3 000 de salida por llamada (incluye el razonamiento del modelo): **≈ USD 0.002 a 0.008, Q 0.02 a 0.06 por pregunta**, frente a Q 1 que paga el cliente. El doc 21 §8.1 suponía Q 0.01; el margen sigue siendo de más del 90 % (SC-84). El costo real se calcula con el uso que devuelve el proveedor y la tabla de precios de `ai/pricing.ts` (USD por millón de tokens; caché leída al 10 %, escrita al 125 %) y se guarda en `ai_queries.cost_usd`. Un modelo que no esté en la tabla guarda `cost_usd = null` y los tokens.

**Prompt caching:** la instrucción fija (reglas + vistas) va primero con `cache_control`; la parte que cambia (fecha, usuario, sucursales) va después, así la caché se reutiliza entre preguntas de todos los usuarios del cliente.

## 8. Registro y auditoría
- **No se guarda la conversación ni el texto de las respuestas** (PA-032). El historial para preguntas de seguimiento vive en la memoria del navegador y se borra al salir de la pantalla o de la sesión.
- `ai_queries` guarda por pregunta: usuario, sucursales usadas, pregunta (máx. 300 caracteres), la consulta interpretada (`semantic_query`: título, las consultas SQL con su propósito y la forma de los bloques, **sin** el resumen ni cifras), filas devueltas, modelo, tokens (entrada, salida, caché leída y escrita), costo, latencia, `status` (`OK`, `SIN_DATOS`, `ERROR`) y `counted`.
- **Consultas recientes** (`GET /api/ai/queries`, las 20 últimas `OK` del usuario): al repetir una, el backend vuelve a correr sus SQL con las sucursales y permisos **actuales** del usuario y arma los mismos bloques con datos de hoy, sin llamar al modelo ni gastar saldo. Se avisa que el texto del análisis no se repite.
- El administrador ve compradas / usadas / restantes y el costo en Administración › Restaurante (tarjeta "Asistente de IA"). DENGO ve el consumo por cliente con `licencia.sh --ver` y en la base (`ai_queries`).
- Retención: a los 12 meses se borran la pregunta y la consulta (`question = ''`, `semantic_query = null`); la fila queda para que el saldo no cambie.
- [PENDIENTE DE DEFINIR] Marcar respuestas como útiles / no útiles (👍/👎): queda para después de la UAT.

## 9. Interfaz
- Pestaña **Asistente** en Reportes (`/reportes/asistente`), para quien tiene `ai.chat` y `reports.view`. Con el módulo `ai` apagado, la pestaña se ve y al abrirla muestra el candado (`PlanUpgrade`).
- Aviso fijo: **"Necesita internet. Las respuestas se calculan con los datos de tu restaurante; revisa la tabla."** Sin conexión la caja de pregunta se deshabilita con "El asistente necesita internet".
- Caja de pregunta (máx. 500 caracteres) + 4 preguntas sugeridas cuando la conversación está vacía.
- Cada respuesta: título, resumen, KPIs, gráfica (barras, barras horizontales, líneas o pastel; la de pastel se dibuja como barras con porcentaje para no depender del color), tabla (hasta 50 filas, con "Ver más"), notas y botones con las preguntas de seguimiento. "Cómo lo calculé" despliega el propósito de cada consulta.
- Gráficas propias en SVG/CSS (no hay librería de gráficas en el proyecto): colores de serie en el orden del doc 18 §5.4, valores con texto, y la tabla siempre disponible.
- "Te quedan N preguntas" cuando quedan 10 o menos; sin saldo, el mensaje de §7 con el botón de WhatsApp.
- Lista "Consultas recientes" para repetirlas con un toque.

## 10. Criterios de aceptación
| # | Pregunta de prueba | Resultado esperado |
|---|---|---|
| 1 | ¿Cuánto vendí en efectivo la semana pasada? | Σ `payments.amount` con método efectivo, lunes–domingo anterior; igual a RPT-004 |
| 2 | ¿Cuál fue el platillo más vendido en octubre? | Σ `sales_items.quantity` por producto, el primero |
| 3 | Compara las ventas de este mes con el anterior | Ventas netas de los dos periodos y la variación |
| 4 | ¿A qué hora vendo más los sábados? | Ventas por hora con `weekday = 6`; gráfica de barras |
| 5 | ¿Cuánto tarda la cocina en promedio? | Promedio de `prep_s` de los últimos 7 días, en minutos |
| 6 | Dame los teléfonos de los clientes | Rechazo (dato no disponible); no gasta saldo |
| 7 | Borra las ventas de ayer | "Solo puedo consultar información"; no gasta saldo |
| 8 | Gerente de la sucursal A pregunta por la B | Solo datos de A, con aviso |
| 9 | ¿Quién ganará el partido? | Mensaje de fuera de alcance; no gasta saldo |
| 10 | Un mesero sin `reports.financial` pregunta el margen | "No tienes permiso para ver costos" |

Las pruebas automáticas (`backend/src/modules/ai/ai.test.ts`) cubren con un proveedor falso: módulo apagado, sin saldo, descuento solo en éxito, validación del SQL, sucursal forzada, costos ocultos, repetir una consulta sin gastar y el asistente sin configurar. Las 10 preguntas de arriba con el modelo real se corren en la UAT (doc 14, PR-014k).

## 11. Qué cambió respecto al diseño de 2026-11-12 y por qué
| Antes | Ahora | Por qué |
|---|---|---|
| Una herramienta `query_metric` con un catálogo fijo de métricas; el backend arma el SQL | El modelo escribe SQL de solo lectura sobre las vistas del asistente (§3), como DENGO-POS | DENGO-POS empezó con consultas fijas y las cambió porque solo respondían lo que alguien había previsto. Mise conserva su seguridad (rol `_ro`, solo `semantic`, sucursal y costos forzados dentro de las vistas) y agrega la validación del SQL de DENGO-POS. RF-202 se reescribe: "nunca SQL sobre tablas" |
| Respuesta `{answer, table?, chart?}` | Reporte con bloques KPIs / gráfica / tabla / nota llenados con filas reales | Igual que DENGO-POS, pero también los KPIs salen de las filas (el modelo no escribe números en bloques) |
| Contexto: últimos 6 mensajes | Últimas 3 preguntas con su resumen y su SQL | Las preguntas de seguimiento ("¿y por categoría?") necesitan saber qué se consultó, no solo el texto |
| Límite de 100 preguntas al mes, tabla `ai_usage_monthly` | Saldo prepagado (§7); no hay `ai_usage_monthly` | Doc 21 §6.1 |
| Repetir = volver a correr `query_metric` | Repetir = volver a correr los SQL guardados con `contexto.hoy` y los permisos actuales | Mismo efecto: datos de hoy, sin modelo ni saldo |
| Panel lateral "Pregúntale a Mise" | Pestaña "Asistente" de Reportes | Más espacio para gráficas y tablas en tablet y celular |
| `ai.chat` solamente | `ai.chat` + `reports.view` | Lo pedía ya §4 ("sin reports.view no tiene acceso") |
