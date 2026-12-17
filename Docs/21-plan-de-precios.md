# 21 — Plan de precios para clientes

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

> **Estado: ✅ aprobado por Deniscito (2026-12-17).** Resuelve PA-014 y PA-060. Mise se vende con la marca **DENGO**. Los planes se configuran en la licencia de cada cliente (`license`, doc 07) con `licencia.sh` (doc 13); **ningún precio va en el código**. Los precios son finales.

**Contenido:** [1. Resumen](#1-resumen) · [2. El mercado en Guatemala](#2-el-mercado-en-guatemala) · [3. Planes](#3-planes) · [4. Cómo se presenta el Básico](#4-cómo-se-presenta-el-básico) · [5. Mensual o anual e implementación](#5-mensual-o-anual-e-implementación) · [6. Extras](#6-extras) · [7. En la nube y seguro](#7-en-la-nube-y-seguro) · [8. Números para DENGO](#8-números-para-dengo) · [9. Facturación FEL](#9-facturación-fel) · [10. Reglas comerciales](#10-reglas-comerciales) · [11. Cómo se configura](#11-cómo-se-configura) · [12. Pendientes](#12-pendientes) · [Anexo A. Investigación de mercado](#anexo-a-investigación-de-mercado)

---

## 1. Resumen

| Plan | Mensual | Anual (2 meses gratis) | Qué trae |
|---|---|---|---|
| **Mise Básico** | Q 300 | Q 3,000 | Operación del restaurante. Sin reportes ni facturación |
| **Mise Pro** ⭐ | **Q 325** | **Q 3,250** | Todo lo del Básico + reportes, recetas y costeo, varias sucursales y dominio propio |
| **Mise Pro con facturación** | **Q 350** | **Q 3,500** | Todo lo de Pro + **2,000 facturas FEL al año** |

| Extra | Precio |
|---|---|
| Implementación (incluye capacitación) | **Q 900** si paga mensual · **Q 700** si paga el año |
| Preguntas al asistente de IA (solo Pro) | **Paquete de 100 preguntas: Q 100**. Más preguntas: se contacta a DENGO |
| 2.ª sucursal (solo Pro) | **Q 150/mes** |
| 3.ª sucursal en adelante | **Q 100/mes** cada una |
| Más de 2,000 facturas al año | Se contacta a DENGO |

- Solo hay pago **mensual** o **anual**. El anual paga 10 meses y usa 12.
- **Usuarios ilimitados** en todos los planes.
- **Precio congelado** para los **3 primeros clientes** (§5.2). No hay otras promociones.
- **Soporte por WhatsApp de 7:00 a 19:00.**

## 2. El mercado en Guatemala

Investigación del 2026-12-17 con las páginas oficiales de precios. El detalle y las fuentes están en el [Anexo A](#anexo-a-investigación-de-mercado).

### 2.1 Qué cobra la competencia (1 sucursal)

| Tramo | Precio al mes | Ejemplos |
|---|---|---|
| Bajo | Q 0–160 | Loyverse (gratis, cobra módulos: US$ 5 por empleado, US$ 25 inventario), Ventamatic Start (gratis), Sabor Suite Básico Q 155 (1 empleado + 1 admin, sin KDS) |
| **Medio (el más común)** | **Q 299–400** | FornaliPOS Esencial Q 299, TuControl Básico Q 299, Petros Q 299, SDIG Express Q 350, Ventamatic Core Q 350, Sabor Suite Avanzada Q 355, Mindy Q 379, TuControl Estándar Q 399; Fudo US$ 35–45 (≈ Q 268–345) |
| Alto o varias sucursales | Q 499–900 | FornaliPOS Profesional Q 499 y Multisucursal Q 899, TuControl Completo Q 499, SDIG Básico Q 500 y Profesional Q 800 |
| Techo (EE. UU., no operan aquí) | US$ 69–399 (≈ Q 530–3,050) | Toast, Lightspeed, TouchBistro, Square Premium; el KDS se cobra aparte (US$ 20–30 por pantalla) |

### 2.2 Lo que hay que saber del mercado

1. **FEL es lo que más pesa.** Casi todos los POS locales la traen: incluida (SDIG), por factura a Q 0.15–0.19 (TuControl, Mindy) o con contrato aparte con el certificador (FornaliPOS con INFILE).
2. **Sucursal extra:** Q 149–200 en la competencia. Mise cobra Q 150 la segunda y Q 100 desde la tercera: más barato que todos a partir de 3 sucursales.
3. **Implementación:** Q 699–750 en la competencia (Mindy, FornaliPOS). Mise cobra Q 700 en anual y Q 900 en mensual, con capacitación incluida.
4. **Capacidad de pago:** un POS de Q 325 es ≈ 8 % de un salario mínimo no agrícola del departamento de Guatemala (Q 4,002.28 en 2026).

### 2.3 Dónde se para Mise Pro

| | Mise Pro Q 325 | Mise Pro con facturación Q 350 | Típico local Q 299–400 |
|---|---|---|---|
| Usuarios | Ilimitados | Ilimitados | 3 a 10, o ilimitados |
| Mesero en su propio celular | ✅ | ✅ | A veces |
| Sigue funcionando sin internet | ✅ | ✅ | Rara vez lo publican |
| KDS (pantalla de cocina) | ✅ | ✅ | Solo en el plan medio |
| Recetas y costo por platillo | ✅ | ✅ | En el plan alto |
| Dominio propio | ✅ | ✅ | No lo publican |
| FEL | — | ✅ 2,000 al año | ✅ |

**Mensaje de venta:** *"Todo tu restaurante en el celular de tus meseros, en la nube y aunque se vaya el internet. Sin límite de usuarios."*

## 3. Planes

Los nombres de los módulos son los de `license.modules` (doc 07).

| | **Básico** Q 300 | **Pro** Q 325 ⭐ | **Pro con facturación** Q 350 |
|---|---|---|---|
| Usuarios | Ilimitados | Ilimitados | Ilimitados |
| Dispositivos activos por sucursal | 6 | 15 | 15 |
| Mesas, para llevar, mesero en celular, comanda impresa | ✅ | ✅ | ✅ |
| KDS (pantalla de cocina) | ✅ | ✅ | ✅ |
| Cobro (efectivo, tarjeta y transferencia con referencia), cuentas divididas, propina | ✅ | ✅ | ✅ |
| Caja y **corte de caja** | ✅ | ✅ | ✅ |
| Sigue funcionando sin internet | ✅ | ✅ | ✅ |
| En la nube, con respaldos diarios (§7) | ✅ | ✅ | ✅ |
| Dirección | `cliente.dengogt.com` | Dominio propio | Dominio propio |
| Dashboard del día | 🔒 | ✅ | ✅ |
| Reportes de ventas, productos, meseros, cocina y caja, con exportación (`advancedReports`) | 🔒 | ✅ | ✅ |
| Recetas, costo por platillo y precio sugerido (`recipes`) | 🔒 | ✅ | ✅ |
| Más sucursales, con reportes de todas juntas (`multiBranch`) | 🔒 | ✅ Q 150 / Q 100 | ✅ Q 150 / Q 100 |
| Asistente de IA sobre los reportes (`ai`) | 🔒 | Paquete de 100 por Q 100 | Paquete de 100 por Q 100 |
| Facturación electrónica FEL (`fel`) | 🔒 | 🔒 | ✅ 2,000 al año |
| Soporte por WhatsApp de 7:00 a 19:00 | ✅ | ✅ prioritario | ✅ prioritario |

- El **corte de caja** se queda en Básico porque sin él no se puede cerrar el turno: es parte de la operación, no un reporte.
- **6 dispositivos en Básico** alcanzan para una caja, un KDS y 4 meseros. Lo que se limita son los dispositivos, no los usuarios.
- **El pago con tarjeta solo registra la referencia** del voucher o de la transferencia. No hay conexión con bancos ni pasarelas de pago.
- **No hay plan gratis ni prueba gratis.** Cada cliente tiene su propio proceso y su propia base (doc 06).

## 4. Cómo se presenta el Básico

El Básico existe para que **Pro se vea como la compra obvia**: solo cuesta Q 25 más y trae mucho más. Es la técnica del "señuelo" (*decoy pricing*). Para que funcione:

1. **En la tabla de precios, Pro va en el centro**, más grande y con la etiqueta **"El más elegido"**. El Básico va a la izquierda, sin destacar.
2. **En el Básico se listan con 🔒 lo que no trae**: dashboard, reportes, recetas y costeo, sucursales, dominio propio, IA y facturación.
3. **La frase de venta:** *"Por solo Q 25 más al mes (menos de Q 1 al día) sabes cuánto vendes, qué platillo te deja más y cuánto te cuesta cada uno."*
4. **Al vendedor:** el Básico no se ofrece de primero. Se presenta Pro y el Básico solo aparece como comparación.
5. **Dentro de la app (aprobado):** en Básico, Reportes, Recetas, el asistente de IA y la facturación se ven en el menú **con candado** y, al abrirlos, una pantalla explica qué trae Pro y cómo pedirlo (WhatsApp de DENGO). El dashboard del inicio del gerente se reemplaza por esa misma invitación.

Todo lo que se dice del Básico es verdad: solo se ordena la información para que la diferencia se note.

## 5. Mensual o anual e implementación

### 5.1 Precios por periodo

| | Básico | Pro | Pro con facturación |
|---|---|---|---|
| Mensual | Q 300/mes | Q 325/mes | Q 350/mes |
| **Anual (2 meses gratis)** | **Q 3,000** | **Q 3,250** | **Q 3,500** |
| Implementación mensual / anual | Q 900 / Q 700 | Q 900 / Q 700 | Q 900 / Q 700 |
| **Primer año pagando mensual** | Q 4,500 | Q 4,800 | Q 5,100 |
| **Primer año pagando anual** | Q 3,700 | Q 3,950 | Q 4,200 |
| **Ahorro con el anual** | **Q 800** | **Q 850** | **Q 900** |

Se presenta como **"paga 10 meses, usa 12, y te ahorras Q 200 en la implementación"**.

La implementación incluye: alta del restaurante, carga del menú, usuarios, mesas e impresoras, afiliación a la facturación (si aplica, §9) y la **capacitación** del personal (meseros, caja, cocina y gerente).

### 5.2 Precio congelado para los 3 primeros

Los **3 primeros clientes** mantienen el precio con el que entraron por **24 meses**, aunque DENGO suba los precios. No hay prueba gratis, referidos ni otros descuentos.

## 6. Extras

### 6.1 Asistente de IA

- Solo en Pro (responde sobre los reportes, que el Básico no tiene).
- Se vende en **paquetes prepagados de 100 preguntas por Q 100**. Quien necesite más contacta a DENGO, que puede darle un mejor precio por volumen.
- El paquete se carga en `limits.aiQuestions` de la licencia; al terminarse, el asistente avisa que se acabaron las preguntas y cómo pedir más (RF-204).
- A DENGO le cuesta ≈ Q 0.01 por pregunta (§8.1).

### 6.2 Sucursales

| Sucursales | Pro (Q/mes) | Pro con facturación (Q/mes) |
|---|---|---|
| 1 | 325 | 350 |
| 2 | 475 | 500 |
| 3 | 575 | 600 |
| 4 | 675 | 700 |
| 5 | 775 | 800 |

- En el anual, las sucursales también llevan 2 meses gratis: Q 1,500 al año la segunda y Q 1,000 desde la tercera.
- Cada sucursal suma 15 dispositivos.
- Con 3 sucursales, Mise Pro con facturación (Q 600) queda por debajo de FornaliPOS Multisucursal (Q 899) y de SDIG Profesional (Q 800).

## 7. En la nube y seguro

Mensaje para el cliente, con lo que el sistema ya hace (doc 06, 09 y 13):

| Lo que se dice | En qué se basa |
|---|---|
| **En la nube:** no se instala nada ni se compra un servidor; se entra desde el celular, la tablet o la computadora | PWA en el navegador, servidor de DENGO (doc 06) |
| **Tu información está segura:** conexión cifrada (HTTPS), contraseñas y PIN cifrados, y cada restaurante tiene **su propia base de datos**, separada de los demás | Caddy con HTTPS, argon2id (doc 07), una base por cliente (doc 06) |
| **Respaldada todos los días:** copia diaria, semanal y mensual, guardada también **fuera del servidor**, y una prueba de restauración cada mes | `respaldo.sh`, Storage Box, `prueba-restauracion.sh` (doc 13 §4) |
| **Sin interrupciones en tu servicio:** si se va el internet del restaurante, se siguen tomando pedidos, imprimiendo comandas y cobrando; todo se sincroniza solo al volver | Modo sin internet (doc 09) |
| **Vigilada las 24 horas:** si algo falla, DENGO recibe una alerta al instante | `monitor.sh` con avisos por Telegram (doc 13 §5) |
| **Todo queda registrado:** quién hizo cada cobro, cancelación o descuento | Bitácora de auditoría (RF-255) |
| **Tus datos son tuyos:** los puedes exportar cuando quieras, aunque canceles | RF-252 |

No se dice "nunca se cae" ni "100 % disponible": el servidor puede tener mantenimiento o fallas. Lo cierto, y lo que más le importa al restaurante, es que **su operación no se detiene** aunque falle el internet.

## 8. Números para DENGO

### 8.1 Supuestos

| Dato | Valor | Fuente o razonamiento |
|---|---|---|
| Mezcla de clientes | 20 % Básico, 30 % Pro, 50 % Pro con facturación; 10 % con una 2.ª sucursal | El Básico está hecho para que casi nadie lo elija |
| Clientes que pagan anual | 40 % | 2 meses gratis + Q 200 menos de implementación |
| Servidor | Hetzner CPX31 en Ashburn (4 vCPU, 8 GB): € 62.99/mes ≈ **Q 540** | Precio oficial del 2026-12-17; euro a ≈ Q 8.6 sin verificar. Ese día Hetzner lo marcaba "no disponible" en Ashburn: confirmar antes de contratar |
| Clientes por servidor | ≈ 20 | Cada proceso usa hasta ~300 MB (alerta de doc 13 §5) + PostgreSQL |
| Respaldo externo + dominio `dengogt.com` | ≈ Q 45/mes | Storage Box BX11 € 3.20 + dominio |
| Dominio propio de cada cliente Pro | ≈ Q 10/mes | Del orden de Q 100–150 al año |
| Facturas FEL | Q 0.15 cada una (lo que le cuestan a DENGO) | 2,000 al año ≈ 167 al mes ≈ Q 25 si las usa todas |
| IA | ≈ Q 0.01 por pregunta (medido en el diseño final: Q 0.02 a 0.06, SC-84) | Claude Haiku 5.5 (US$ 0.10 / 0.50 por millón de tokens); el asistente hace de 2 a 5 llamadas por pregunta (doc 10 §7). Con Q 1 por pregunta el margen sigue arriba del 90 % |
| Soporte | ≈ Q 60 por cliente al mes | ~45 min al mes por cliente. **Es el costo que más pesa** |

### 8.2 Ingreso promedio por cliente

| Concepto | Q/mes |
|---|---|
| Promedio con la mezcla | 0.2 × 300 + 0.3 × 325 + 0.5 × 350 + 0.1 × 150 = **347.50** |
| Menos el efecto del anual (40 % × 2/12) | × 0.933 = **≈ 324** |
| Costo variable (soporte 60 + FEL 0.5 × 25 + dominio 0.8 × 10) | ≈ 81 |
| **Contribución por cliente** | **≈ 243** |

No incluye la implementación ni los paquetes de IA, que son ingreso extra casi sin costo.

### 8.3 Escenarios

| Clientes | Ingreso/mes | Servidores | Costo fijo | Costo variable | **Margen** | % |
|---|---|---|---|---|---|---|
| 5 | Q 1,620 | 1 | Q 585 | Q 405 | **Q 630** | 39 % |
| 10 | Q 3,240 | 1 | Q 585 | Q 810 | **Q 1,845** | 57 % |
| 20 | Q 6,480 | 1 | Q 585 | Q 1,620 | **Q 4,275** | 66 % |
| 40 | Q 12,960 | 2 | Q 1,170 | Q 3,240 | **Q 8,550** | 66 % |

- **Punto de equilibrio:** Q 585 ÷ Q 243 ≈ **3 clientes** pagan el servidor.
- Sin contar impuestos ni el tiempo de desarrollo.
- **Mientras haya menos de 5 clientes** se puede empezar con un servidor más chico y subirlo después (Hetzner cambia de tipo con un reinicio, doc 13 §7.4).

## 9. Facturación FEL

**Entra al alcance (decisión de Deniscito, 2026-12-17)** y se implementa igual que en DENGO-POS. El diseño técnico está en doc 22.

- **Pro con facturación: 2,000 facturas al año por Q 25 más al mes.** Las 2,000 son un **bolsón anual**: se cuentan por año de contrato, se paguen mensual o anual. Quien necesite más contacta a DENGO.
- **Por qué solo Q 25 más:** cobrar Q 50 más llevaría el plan a Q 375, demasiado para el cliente objetivo. Con Q 25 la diferencia es tan chica que la mayoría toma el plan con facturación, y quien no la quiere paga Q 325 en vez de Q 300.
- **Credenciales:** DENGO entrega al restaurante sus credenciales y lo guía en la afiliación al certificador. **El restaurante no trata directamente con el certificador.**

## 10. Reglas comerciales

| Regla | Propuesta | Cómo lo hace el sistema |
|---|---|---|
| Sin contrato en mensual | Se cancela cuando quiera, avisando antes del siguiente cobro | — |
| Los datos son del cliente | Siempre puede exportarlos, aun suspendido | RF-252: la exportación sigue disponible |
| Pago atrasado | **7 días de gracia**, luego solo lectura | `license.grace_days = 7`, estado `GRACIA` → `SOLO_LECTURA` (RF-256) |
| Aviso de vencimiento | 15 días antes, un aviso diario | RF-256, S-32 |
| Subir o bajar de plan | Se aplica de inmediato; se cobra o abona la diferencia en el siguiente pago | `licencia.sh --plan` |
| Anual | Precio congelado los 12 meses. Devolución solo en los primeros 30 días (lo no usado, sin la implementación) | — |
| Dominio propio (Pro) | Como lo quiera el cliente: lo trae él o DENGO lo registra a su nombre. Si baja a Básico, pasa a `cliente.dengogt.com` | `nuevo-cliente.sh` con el dominio del cliente |
| Subida de precios | Una vez al año como máximo, avisando con 30 días | — |

## 11. Cómo se configura

Cada plan es una combinación de la tabla `license` (doc 07). El precio no se guarda en el sistema, solo el plan, los módulos y los límites.

| Plan (`license.plan`) | `modules` | `limits` |
|---|---|---|
| `BASICO` | `recipes`, `advancedReports`, `multiBranch`, `ai` y `fel` en `false` | `branches: 1`, `devices: 6`, `aiQuestions: 0`, `felInvoicesPerYear: 0` |
| `PRO` | `recipes: true`, `advancedReports: true`, `multiBranch: true` si tiene más de una sucursal, `ai: true` si compró un paquete, `fel: false` | `branches: N`, `devices: 15 × N`, `aiQuestions`: preguntas compradas |
| `PRO_FEL` | igual a `PRO` + `fel: true` | + `felInvoicesPerYear: 2000` |

Ejemplo: `licencia.sh LaFonda --plan PRO_FEL --modulos recipes,advancedReports,fel --hasta 2027-12-31`.

Lo que el sistema hace con la licencia está en RF-257 a RF-259 (doc 02).

## 12. Pendientes

Ninguno bloquea. Se resuelven al vender:

1. Disponibilidad del servidor en Ashburn y tipo de cambio del euro.
2. PA-021: la impresora que compre el primer restaurante.

---

## Anexo A. Investigación de mercado

Investigación hecha el 2026-12-17 a partir de las páginas oficiales de precios de cada proveedor. Lo que solo salió de un tercero está marcado como *secundaria*. Los precios cambian: revisar antes de cada ajuste.


**Fecha de consulta de todas las fuentes:** 17 de diciembre de 2026.
**Tipo de cambio usado:** Q7.65754 por US$1, tipo de cambio de referencia del Banco de Guatemala vigente el jueves 17/12/2026 ([banguat.gob.gt/tipo_cambio](https://www.banguat.gob.gt/tipo_cambio/)). Las conversiones son aproximadas.

**Cómo leer esto:**
- *Fuente primaria* es la página oficial de precios del proveedor. *Secundaria* es un tercero (Capterra, NerdWallet, blogs, competidores). Cuando el dato es secundario, se indica.
- Precios en USD sin impuestos, salvo que se diga otra cosa. Los precios en Q de los proveedores guatemaltecos son los que publican (Petros dice "IVA incluido"; los demás no lo aclaran).
- "No publicado" significa que la página oficial no lo muestra (el precio se da por cotización).

---

### 1. Tabla comparativa

#### 1a. Proveedores guatemaltecos (precios en quetzales, publicados por el proveedor)

| Proveedor | Plan | Q/mes | ≈ US$/mes | Opción anual | Qué incluye (según la página) | Fuente | Fecha |
|---|---|---|---|---|---|---|---|
| **Sabor Suite** | Sucursal Básico | Q155 por sucursal | 20.24 (fuera de GT: US$21) | "Pago anual con descuento", % no publicado | 1 empleado + 1 administrador | [saborsuite.com/pos-para-restaurantes](https://saborsuite.com/pos-para-restaurantes/), [saborsuite.com](https://saborsuite.com/) | 17-12-2026 |
| Sabor Suite | Sucursal Avanzada | Q355 por sucursal | 46.36 (fuera de GT: US$45) | igual | Usuarios ilimitados + KDS; reportes consolidados multisucursal. FEL "listo", sin precio | ídem | 17-12-2026 |
| **FornaliPOS** | Esencial | Q299 | 39.05 | **"2 meses gratis"** al pagar anual (precio anual no publicado) | 1 sucursal / 3 usuarios; caja, monitor de cocina, inventario y recetas, reportes, FEL vía INFILE (el contrato con INFILE lo paga el cliente aparte) | [fornalipos.com](https://www.fornalipos.com/), [fornalipos.com/sistema-para-restaurantes-guatemala](https://www.fornalipos.com/sistema-para-restaurantes-guatemala) | 17-12-2026 |
| FornaliPOS | Profesional | Q499 | 65.16 | igual | 1 / 5 usuarios; + costo real y ganancia por platillo, análisis Pro, delivery con app de repartidores, soporte prioritario | ídem | 17-12-2026 |
| FornaliPOS | Multisucursal | Q899 | 117.40 | igual | 3 sucursales / 10 usuarios; + bodega central, traslados, producción por lotes, reportes por sucursal | ídem | 17-12-2026 |
| **TuControl** | Básico | Q299 | 39.05 | No publicada | Usuarios ilimitados, 1 POS, 1 sucursal, 100 ventas/mes (Q1.00 por venta extra), FEL Q0.15 c/u, Q30 de crédito IA | [tucontrol.com/restaurantes](https://www.tucontrol.com/restaurantes), [tucontrol.com](https://www.tucontrol.com/) | 17-12-2026 |
| TuControl | Estándar | Q399 | 52.11 | No publicada | 2 POS, 2 sucursales, 500 ventas (Q0.80 extra), FEL Q0.15 | ídem | 17-12-2026 |
| TuControl | Completo | Q499 | 65.16 | No publicada | 10 POS, 10 sucursales, 2,500 ventas (Q0.20 extra), FEL Q0.15 | ídem | 17-12-2026 |
| **Petros** | Emprendedor | Q299 (IVA incl.) | 39.05 | "Sin contrato anual"; no hay precio anual | POS, caja, FEL, inventario, clientes. Extra: 10 usuarios Q100/mes; bodega extra Q149/mes. Es un ERP general, no específico de restaurante | [petros.gt/soluciones/punto-de-venta-guatemala](https://petros.gt/soluciones/punto-de-venta-guatemala) | 17-12-2026 |
| **SDIG** | Express | Q350 | 45.71 | Q321/mes pagando anual (−8.3%) | 1 sucursal, 2 dispositivos; FEL incluida sin costo adicional, inventario de ingredientes, mesas/llevar/domicilio, pedidos desde celular, cuadre de caja | [sdigweb.com/restaurante.html](https://sdigweb.com/restaurante.html) | 17-12-2026 |
| SDIG | Básico | Q500 | 65.30 | Q458/mes anual | 3 sucursales, 4 dispositivos | ídem | 17-12-2026 |
| SDIG | Profesional | Q800 | 104.47 | Q733/mes anual | 6 sucursales, 7 dispositivos | ídem | 17-12-2026 |
| SDIG | Premium | Q1,600 | 208.94 | Q1,466/mes anual | 8 sucursales, 10 dispositivos. Extras: dispositivo Q50/mes, sucursal Q200/mes | ídem | 17-12-2026 |
| **Ventamatic** | Start | Q0 | 0 | — | 5 usuarios + 100 facturas FEL "de por vida" | [ventamatic.com/pos-restaurantes](https://ventamatic.com/pos-restaurantes) | 17-12-2026 |
| Ventamatic | Core | desde Q350 | 45.71 | No publicada | Conexión FEL (cada factura se cobra aparte por volumen), KDS, soporte prioritario; 1 sucursal por licencia | ídem | 17-12-2026 |
| **Mindy** | Premium (único) | Q379 (desde el mes 2) | 49.49 | No publicada | Pago inicial único **Q699** (implementación, capacitación, 1.er mes y activación FEL con 100 facturas). Incluye módulo restaurante, KDS, 30 facturas/mes, 10 colaboradores. Extras: factura Q0.19, sucursal Q149/mes, colaborador Q19/mes, tienda en línea Q179/mes | [mindy.gt/restaurantes](https://mindy.gt/restaurantes/) | 17-12-2026 |

#### 1b. Proveedores internacionales con precio público

| Proveedor | Plan | US$/mes | ≈ Q/mes | Opción anual | Qué incluye | Fuente | Fecha |
|---|---|---|---|---|---|---|---|
| **Loyverse** | POS (gratis) | 0 | 0 | — | POS, analítica 31 días, inventario básico, lealtad, pantalla cliente, **KDS gratis**, multitienda, integraciones | [loyverse.com/pricing](https://loyverse.com/pricing) | 17-12-2026 |
| Loyverse | Add-on Gestión de empleados | 5 por empleado | 38.29 | US$50/año ("Save 2 months") | Turnos, permisos, control de horas | ídem | 17-12-2026 |
| Loyverse | Add-on Inventario avanzado | 25 por tienda | 191.44 | US$250/año | Órdenes de compra, transferencias, conteos, etc. | ídem | 17-12-2026 |
| Loyverse | Add-on Historial ilimitado | 7 por tienda | 53.60 | US$70/año | Reportes sin límite de 31 días | ídem | 17-12-2026 |
| **Fudo** (sitio /es/, versión México, en USD) | Avanzado | 35 | 268.01 | Semestral −10%, **anual −15%** | Usuarios ilimitados, inventario (productos e ingredientes, alertas), app móvil, soporte y capacitación sin costo | [fu.do/es/precios](https://fu.do/es/precios/) | 17-12-2026 |
| Fudo | Pro | 45 | 344.59 | igual | + conteos de stock, inventario valorizado, fichas técnicas (recetas). Add-ons: KDS US$10, gestión de mesas US$5, ventas por comensal US$2, apps de delivery US$15, Recepcionista IA US$40 | ídem | 17-12-2026 |
| **Poster POS** | Mini | 26 / 29* | 199 / 222 | Toggle "Annual payment"; descuento ≈10% implícito | 1 caja, 100 productos/recetas, inventario con descuento automático, reportes, lealtad, menú QR, asistente IA, P&L. Sin KDS | [joinposter.com/en/pricing](https://joinposter.com/en/pricing) | 17-12-2026 |
| Poster POS | Business | 44 / 49* | 337 / 375 | igual | 300 productos; + app de mesero, KDS, modificadores, promociones, delivery, nómina | ídem | 17-12-2026 |
| Poster POS | Pro | 62 / 69* | 475 / 528 | igual | 1,500 productos; + reservaciones, control de acceso avanzado. Extras: caja adicional US$19, mesero móvil US$27/mes por 3 (+US$9 c/u), sucursal adicional al precio del plan | ídem | 17-12-2026 |
| **Square for Restaurants** (EE. UU.; no opera en Guatemala) | Free | 0 por local | 0 | — | Menú, pickup, pedidos en línea; procesamiento 2.6% + 15¢ | [squareup.com/us/en/point-of-sale/restaurants/pricing](https://squareup.com/us/en/point-of-sale/restaurants/pricing) | 17-12-2026 |
| Square | Plus | 49 por local | 375 | Prueba 30 días | + inventario, cierre de día; KDS US$30/mes por dispositivo; procesamiento 2.5% + 15¢ | ídem | 17-12-2026 |
| Square | Premium | 149 por local | 1,141 | Prueba 30 días | + cursos y asientos; KDS US$20/mes por dispositivo; 2.4% + 15¢ | ídem | 17-12-2026 |
| **Toast** (solo EE. UU./CA/IE/AU, referencia) | Starter Kit | 0 | 0 | — | Hardware a US$0 a cambio de mayor % de procesamiento (3.09–3.69% + 15¢) | *Secundaria*: [NerdWallet, act. 6-ago-2026](https://www.nerdwallet.com/business/software/reviews/toast-pos). La página oficial [pos.toasttab.com/pricing](https://pos.toasttab.com/pricing) devolvió 403 | 17-12-2026 |
| Toast | Point of Sale | desde 69 | 528 | No publicada | Procesamiento 2.49% + 15¢ si se compra hardware. Hardware aparte (Toast Go 3 US$599) | ídem (secundaria) | 17-12-2026 |
| **Lightspeed Restaurant** (EE. UU.) | Starter / Essential / Premium | 69 / 189 / 399 | 528 / 1,447 / 3,055 | La página no indica periodo de cobro ni anual | Starter ya incluye multilocal e inventario avanzado; KDS **US$30/pantalla/mes** aparte | [lightspeedhq.com/pos/restaurant/pricing](https://www.lightspeedhq.com/pos/restaurant/pricing/) | 17-12-2026 |
| **TouchBistro** (EE. UU./CA) | Point of Sale | desde 69 | 528 | No publicada | Hardware y procesamiento aparte. KDS, inventario, reservas, etc. = add-ons a cotizar. Promo "3 months free" (condiciones no explicadas) | [touchbistro.com/pricing](https://www.touchbistro.com/pricing/) | 17-12-2026 |
| TouchBistro | Essentials Bundle | desde 119 | 911 | — | Incluye hardware y pagos integrados | ídem | 17-12-2026 |
| **Treinta** (opera en Guatemala según su FAQ) | Básico / Pro | COP 39,900 / 79,900 (sitio Colombia) | — | **Anual −25%**; además 80% de descuento en el primer pago (primeros 3 días) | Pro: recetas, app + web, facturación electrónica ilimitada (en Colombia). Es POS de comercio general, no de restaurante. Capterra lista Pro a US$17.99/mes (*secundaria*) | [treinta.co](https://www.treinta.co/) | 17-12-2026 |
| **Bistrosoft** (Argentina, ARS + IVA) | Inicial / Emprendedor / Avanzado / Premium | ARS 21,600 / 70,000 / 90,000 / 110,000 | — | **Anual −15%** pago adelantado | Inicial: 1 usuario, 20 mesas, 1 impresora. Emprendedor: usuarios ilimitados, costos y recetas. Avanzado: + apps de delivery, KDS y comandera móvil incluidos (ARS 24,500 c/u en planes bajos). Premium: + multilocal y API | [bistrosoft.com/precios](https://www.bistrosoft.com/precios) | 17-12-2026 |

\* Poster muestra dos precios por plan; por el toggle "Annual payment", el menor parece ser el anual, pero la página no lo rotula.

#### 1c. Referencia centroamericana: tarifario de POS de BAC Credomatic (2024)

El PDF "Tarifario de Sistemas de Puntos de Venta – Comercios Afiliados", actualizado al 05/04/2024 ([baccredomatic.com, PDF](https://www.baccredomatic.com/sites/default/files/2024-04/Tarifario_Final_Sistemas_de_Punto_de_Venta_CA_Actualizacion_05_04_24_VF_Aprobado_WEB.pdf)), lista software que BAC revende a sus comercios. No dice a qué país aplica (menciona "ISV", impuesto de Honduras) y tiene más de 2 años. Asigné cada monto a su producto por el orden del PDF, así que hay que revisarlo:

| Producto | Mensualidad US$ | ≈ Q | Implementación US$ |
|---|---|---|---|
| HioPos (sin equipo) | 69.00 | 528 | — |
| Front Rest (ICG) | 74.50 | 570 | 172.50 |
| Atki Restaurante | 85.00 | 651 | 100.00 |
| TPV ISPOS Front Rest | 140.50 | 1,076 | 172.50 |
| Equipo Hiopos Cloud TPV | 760 por máquina | — | — |

#### 1d. Precios no verificables en fuente primaria

| Proveedor | Lo que se encontró | Estado |
|---|---|---|
| **Soft Restaurant** (National Soft, MX) | Su sitio tiene enlaces "Precio", pero no muestra montos. Dice "más de 42,000 restaurantes en 14 países" sin listarlos ni nombrar distribuidor en Guatemala. Un competidor (Meniu) cita LITE MXN 754/mes y PRO MXN 1,102/mes | **No verificado**. Solo una fuente secundaria parcial (competidor) |
| **Wansoft** | wansoft.com/precios es un dominio en venta. Un competidor dice que tiene planes básico, inventarios y PRO sin precio público | No verificado |
| **Parrot** | parrotsoftware.com.mx/precios da 404 | No verificado |
| **Restaurant.pe / Mr. Go** | No aparece página oficial de precios | No verificado |
| **iiko** | La URL de precios da 404 | No verificado |
| **Clover** | Las páginas oficiales no se pudieron leer (contenido dinámico). Fuentes secundarias se contradicen: paquetes con hardware de US$105–205/mes a 36 meses; software restaurante entre ~US$55 y US$190/mes según la fuente. No opera en Guatemala | Solo secundario |
| **Odoo POS** | odoo.com/pricing muestra precios en CAD según la ubicación desde la que se consultó (Standard ≈ CAD 35.20 por usuario/mes anual, CAD 44–55 mensual). Un tercero (oec.sh) dice que Guatemala tiene una lista de precios LATAM en USD más barata, pero sus cifras no cuadran | No verificado para Guatemala |
| **Alegra POS** | La página de Guatemala no carga precios y el sitio no lista Guatemala entre sus países | No verificado / posiblemente no opera en GT |
| **Siigo** | Solo apareció su página de Perú, sin presencia confirmada en Centroamérica | No investigado a fondo |

---

### 2. Detalle por bloque

#### 2.1 POS internacionales

- **Loyverse** es el "gratis" de referencia: POS, KDS y multitienda sin costo. Cobra módulos sueltos: empleados US$5 por empleado, inventario avanzado US$25 por tienda, historial ilimitado US$7 por tienda. Anual = "Save 2 months" (10 meses por 12). Cada add-on tiene 14 días de prueba sin tarjeta.
- **Fudo** (Argentina, presente en Guatemala según Capterra y Software Advice, *secundario*). En su sitio en español (versión México, USD): Avanzado US$35 y Pro US$45, usuarios ilimitados. KDS (+US$10) y mesas (+US$5) son add-ons. Ofrece −10% semestral y −15% anual, sin costo de instalación ni contrato, y prueba gratis de duración no indicada. No publica precio específico para Guatemala.
- **Poster** cobra US$26–69 por plan con una caja incluida. Caja adicional US$19, meseros móviles US$27 por 3 y cada sucursal paga un plan. Prueba de 15 días en el plan Pro. Su IA (Postie) es gratis hasta 20 acciones al mes y después US$10 por 100 acciones.
- **EE. UU. (Square, Toast, Lightspeed, TouchBistro, Clover):** US$49–399 por local, más KDS de US$20–30 por pantalla al mes, más comisión de procesamiento. No operan en Guatemala; sirven solo como techo de referencia.
- **Treinta y Bistrosoft:** POS latinoamericanos de bajo precio en moneda local, con descuento anual agresivo (Treinta −25%, Bistrosoft −15%).
- **Soft Restaurant, Wansoft, Parrot, Restaurant.pe, iiko:** precio por cotización o no verificable.

#### 2.2 Guatemala

**POS con precio público en Q:**
- **Rango de entrada:** Q155 (Sabor Suite Básico) a Q299–Q379 (FornaliPOS, TuControl, Petros, SDIG Express Q350, Ventamatic Core Q350, Mindy Q379).
- **Rango medio:** Q355–Q500 (Sabor Suite Avanzada Q355, TuControl Estándar Q399, Fornali Profesional Q499, TuControl Completo Q499, SDIG Básico Q500).
- **Multisucursal o alto:** Q800–Q1,600 (SDIG Profesional/Premium, Fornali Multisucursal Q899).

**Formas de cobro que se ven en Guatemala:**
- Por sucursal: Sabor Suite y Ventamatic.
- Por dispositivos o puntos de venta: SDIG y TuControl.
- Por usuarios: Fornali (3/5/10 incluidos, Q50 por extra) y Mindy (10 incluidos, Q19 por extra).
- Por volumen de ventas o facturas: TuControl (100/500/2,500 ventas), Mindy (30 facturas incluidas).
- Sucursal adicional: Q149 (Mindy), Q199 (Fornali), Q200 (SDIG).

**Cobros de entrada:** Mindy Q699 obligatorio (incluye el 1.er mes), Fornali Q750 opcional y BAC (2024) US$100–172.50. Los demás no publican cobro de instalación.

**Pruebas gratis:** TuControl 15 días, Petros 15, Fornali 14 y Mindy 7. Ventamatic tiene plan gratis permanente con 100 FEL. SDIG solo ofrece demo, sin prueba.

**FEL:** casi todos los locales la integran; es el diferenciador local (Mise aún no la tiene).
- Cobro por factura: TuControl Q0.15 y Mindy Q0.19, más allá de las incluidas.
- Incluida: SDIG la incluye "sin costo adicional".
- Aparte con el certificador: FornaliPOS exige contrato propio con INFILE.

**Precios de certificadores FEL (Infile, Digifact, Guatefacturas, G4S, Megaprint):** **ninguno publica tarifa oficial**.
- Recurrente (6-feb-2026, *secundaria*): INFILE "desde Q99/mes". Rangos generales sin atribuir a un certificador: 1–50 facturas Q99–199/mes, 50–200 Q199–499, 200–1,000 Q499–999, más de 1,000 desde Q0.25 por factura; "Q0.25 a Q1.50 por factura según volumen" ([recurrente.com](https://www.recurrente.com/blog/factura-electronica-fel-guatemala)).
- Mindy: "La SAT no te cobra una tarifa por emitir el DTE"; el costo viene del certificador o del sistema ([mindy.gt](https://mindy.gt/cuanto-cuesta-la-facturacion-electronica-en-guatemala/)).
- Las cifras por factura que se ven publicadas por proveedores POS (Q0.15–0.19) son menores que el rango de Recurrente; probablemente los POS compran volumen.

#### 2.3 Prácticas de promoción observadas (con ejemplos)

| Práctica | Ejemplos concretos |
|---|---|
| **Anual = "2 meses gratis"** (≈16.7%) | Loyverse ("Save 2 months": US$50/año vs US$5/mes); FornaliPOS ("2 meses gratis" al pagar anual) |
| **Anual con % de descuento** | Fudo −15% (semestral −10%); Bistrosoft −15%; Treinta −25%; SDIG ≈ −8.3% (Q350 → Q321); Poster ≈ −10% implícito; Sabor Suite "con descuento" sin % |
| **Prueba gratis** | 7 días (Mindy), 14 (Fornali, add-ons de Loyverse), 15 (TuControl, Petros, Poster), 30 (Square Plus/Premium); casi todas "sin tarjeta" |
| **Freemium permanente** | Loyverse (POS + KDS gratis, cobra módulos); Ventamatic Start (100 FEL gratis); Square Free; Toast Starter Kit |
| **Cobro inicial o de implementación** | Mindy Q699 obligatorio que incluye el 1.er mes (lo presenta como "implementación + capacitación + FEL"); Fornali Q750 opcional; BAC US$100–172.50 |
| **Hardware subsidiado** | Toast: hardware a US$0 con mayor % de procesamiento; Shopify POS: "free hardware with 1 year of POS Pro" (resultado de búsqueda en shopify.com); Clover: crédito de US$450 al comprar equipos (*secundario*, encabezado de su página) |
| **Promos de bienvenida** | TouchBistro "3 months free"; Treinta 80% de descuento en el primer pago (primeros 3 días) y ruleta de 50%; Clover UK 90 días gratis (*secundario*) |
| **Sin contrato / cancela cuando quieras** | Fudo, Fornali, Petros, Sabor Suite, Bistrosoft, Mindy; es argumento de venta estándar |
| **Referidos / partners** | Mindy paga 15% de comisión a partners que refieren (comisión, no descuento al cliente); TuControl da descuento por usar también Kluvi (monto no publicado) |
| **Add-ons modulares** | KDS: Fudo +US$10, Square +US$20–30, Lightspeed +US$30/pantalla; mesas (Fudo +US$5); meseros móviles (Poster); delivery (Fornali Q149 en Esencial); IA (Fudo Recepcionista IA US$40; Poster Postie US$10/100 acciones; TuControl Q30 de crédito IA) |
| **Precio fundador / early adopter** | No encontré ejemplos publicados en estos proveedores |

#### 2.4 Economía de referencia (Guatemala y costos de operación)

**Tipo de cambio:** Q7.65754 por US$1 (Banguat, referencia del 17/12/2026, [fuente](https://www.banguat.gob.gt/tipo_cambio/)).

**Salario mínimo 2026** (Acuerdo Gubernativo 256-2025, publicado el 22-dic-2025, vigente desde el 1-ene-2026, [AGN](https://agn.gt/asi-quedan-los-montos-del-salario-minimo-para-el-2026/)):

| Circunscripción | Actividad | Diario | Mensual | ≈ US$ |
|---|---|---|---|---|
| C1 (departamento de Guatemala) | No agrícola | Q131.58 | Q4,002.28 | 522.66 |
| C2 (resto del país) | No agrícola | Q125.49 | Q3,816.90 | 498.45 |

- A eso se suma la bonificación incentivo de Q250 (C1 no agrícola total Q4,252.28).
- **Salario 2027:** al 17-dic-2026 no encontré acuerdo publicado. La Comisión Nacional del Salario terminó sin acuerdo el 27-oct-2026 y decide el Presidente ([Emisoras Unidas](https://emisorasunidas.com/nacional/2026/10/27/sin-acuerdos-para-fijacion-de-los-salarios-minimos-2027/)).
- Para dimensionar: un POS de Q299 equivale a ≈7.5% de un salario mínimo C1 no agrícola; uno de Q155, a ≈3.9%.

**Número de restaurantes:** la cifra más citada es ≈18,533 restaurantes formales, sin contar puestos informales, atribuida a la Gremial de Restaurantes. Es probablemente un dato de ~2015 que no pude fechar con certeza; *secundaria* vía búsqueda. La Gremial proyectaba que 2026 cerraría con ≈10% de crecimiento en ventas y aperturas ([La Hora, 29-jul-2026](https://lahora.gt/lh-economia/jveliz/2026/07/29/la-paradoja-del-sector-gastronomico-mas-ventas-pocas-utilidades-pero-con-un-mercado-en-crecimiento/)). No encontré datos de disposición a pagar SaaS de PYMES guatemaltecas.

**Hetzner Cloud, Ashburn (us-east).** Precios en EUR sin IVA; la página no muestra USD ([regular-performance](https://www.hetzner.com/cloud/regular-performance/), [general-purpose](https://www.hetzner.com/cloud/general-purpose/)):

| Plan | Tipo | vCPU | RAM | Disco | Tráfico incluido | €/mes (ASH) |
|---|---|---|---|---|---|---|
| CPX31 | compartida | 4 | 8 GB | 160 GB | 3 TB | **€62.99** |
| CCX13 | dedicada | 2 | 8 GB | 80 GB | 1 TB | €43.99 |
| CCX23 | dedicada | 4 | 16 GB | 160 GB | 2 TB | €87.99 |

- No existe CCX de 4 vCPU con 8 GB.
- En la UE el equivalente es más barato: CPX32 (4 vCPU / 8 GB) cuesta €30.49 en Helsinki.
- Los botones de pedido mostraban "This product is currently unavailable. Please check back later" el 17-12-2026.

**Hetzner Storage Box BX11:** 1 TB por €3.20/mes sin IVA, solo en FSN1 (Alemania) y HEL1 (Finlandia). Hay cuota de setup única, pero la página no muestra el monto ([bx11](https://www.hetzner.com/storage/storage-box/bx11/)).

**Claude API, para el costo del chatbot de IA** ([platform.claude.com/docs/en/about-claude/pricing](https://platform.claude.com/docs/en/about-claude/pricing)):

| Modelo | Entrada | Salida | Lectura de caché | Batch |
|---|---|---|---|---|
| **Claude Haiku 5.5** (prompts ≤100k tokens) | US$0.10 / MTok | US$0.50 / MTok | US$0.01 / MTok | −50% |
| Claude Haiku 5.5 (prompts >100k tokens) | US$0.50 / MTok | US$2.50 / MTok | — | — |
| Claude Haiku 4.5 | US$1 / MTok | US$5 / MTok | — | — |
| Claude Sonnet 5.5 (referencia) | US$2 / MTok | US$10 / MTok | — | — |

- La inferencia solo en EE. UU. (`inference_geo: "us"`) cuesta 1.1x.
- **Estimación por pregunta (cálculo mío, no del proveedor):** ~8,000 tokens de entrada (instrucciones + datos del reporte + herramientas) y ~500 de salida.
  - Haiku 5.5: ≈ US$0.0008 + US$0.00025 = **≈US$0.001 por pregunta** (≈Q0.008). 1,000 preguntas al mes por cliente ≈ US$1–2.
  - Haiku 4.5: ≈ **US$0.0105 por pregunta**.
  - Con 15,000 tokens de entrada, Haiku 5.5 sube a ≈US$0.0018 por pregunta.

---

### 3. Hallazgos clave

**Rangos de precio para un restaurante pequeño (1 sucursal):**

| Tramo | Precio | Quién está ahí |
|---|---|---|
| **Bajo** | **Q0–Q160/mes** (US$0–21) | Loyverse gratis (KDS incluido; cobra empleados US$5 c/u e inventario avanzado US$25), Ventamatic Start gratis, Sabor Suite Básico Q155 (usuarios limitados, sin KDS) |
| **Medio (el más poblado)** | **Q299–Q400/mes** (US$39–52) | FornaliPOS Esencial Q299, TuControl Básico Q299, Petros Q299, SDIG Express Q350 (Q321 anual), Ventamatic Core Q350, Sabor Suite Avanzada Q355, Mindy Q379, TuControl Estándar Q399; Fudo US$35–45 (≈Q268–345) y Poster US$26–49 (≈Q199–375) |
| **Alto / completo** | **Q499–Q900/mes** (US$65–117) | FornaliPOS Profesional Q499 y Multisucursal Q899, TuControl Completo Q499, SDIG Básico Q500 y Profesional Q800; Poster Pro US$62–69 (≈Q475–528) |
| **Techo internacional** | **US$69–399/mes** (Q528–3,055) | Toast, Lightspeed, TouchBistro, Square Premium, sin contar KDS (US$20–30 por pantalla) ni procesamiento. BAC CA 2024: US$69–140.50 más implementación |

**Lo que incluye el tramo medio guatemalteco:**
- Casi siempre: FEL integrada (cobrada por factura o incluida), caja/cuadre e inventario o recetas.
- El KDS suele venir en el plan medio (Sabor Suite Avanzada, Mindy, Ventamatic Core, Fornali Esencial).
- La IA aparece como crédito o add-on (TuControl Q30 de crédito; Fudo US$40 por Recepcionista IA; Poster por acciones).

**Ejes de escalado más comunes:**
- Sucursales (sucursal extra Q149–Q200).
- Usuarios (Q19–Q50 por usuario extra).
- Dispositivos (Q50; caja Poster US$19).
- Volumen de ventas o facturas (Q0.15–0.19 por FEL; TuControl Q0.20–1.00 por venta extra).

**Patrones de promoción típicos:**
- Descuento anual entre ≈8% y 25%. El más común es 15% o "2 meses gratis" (≈16.7%), usado por Loyverse y FornaliPOS.
- Prueba de 7–15 días sin tarjeta (30 en EE. UU.).
- "Sin contrato, cancela cuando quieras".
- Implementación opcional u obligatoria de Q699–Q750; Mindy la hace atractiva incluyendo el 1.er mes y 100 facturas.
- Plan gratis permanente con límites (Loyverse, Ventamatic).
- Hardware subsidiado solo en los grandes de EE. UU.
- No encontré "precio fundador" publicado.

**Brechas y limitaciones:**
- Sin precio público: Soft Restaurant, Wansoft, Parrot, Restaurant.pe, iiko, Clover (oficial) y Odoo para Guatemala. Tampoco la tarifa oficial de ningún certificador FEL (Infile, Digifact, etc.).
- Toast se tomó de NerdWallet porque su página devolvió 403.
- El tarifario de BAC es de 2024, de país no especificado, y la asignación de montos se hizo por el orden del PDF.
- Fudo no publica precio por país para Guatemala; el dato es de su versión México en USD.
- La cifra de ~18.5 mil restaurantes es antigua y no está fechada con certeza.
