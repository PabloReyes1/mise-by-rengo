# 20 — Manual de usuario

> ⚠️ **IMPORTANTE — REGLA DEL PROYECTO:** La documentación vive en `Docs/` en formato `.md` y **se actualiza cada vez que se hace un cambio**. Registra cada cambio en el [Control de cambios](README.md#control-de-cambios).

> 📘 **Manual completo en PDF (2026-12-17):** [manual/Manual-de-uso-Mise.pdf](manual/Manual-de-uso-Mise.pdf), 65 páginas A4 con 66 capturas numeradas y la tabla de botones de cada una, en 13 capítulos (antes de empezar, entrar, barra de arriba, mesero, caja y corte, cocina, gerente, facturación electrónica, administración, sin internet, tu plan, problemas frecuentes y glosario). Es el que se entrega a los restaurantes; este documento queda como resumen y guía para QA. Cómo se vuelve a generar: [§11](#11-cómo-se-genera-el-manual-en-pdf).

Manual para el personal del restaurante (mesero, caja, cocina, gerente y administrador) y para quien prueba el sistema (QA). Corresponde a la versión del 2026-12-06 (cierre de H4). Las capturas son del ambiente de pruebas con el tema Botanical Graphite.

**Contenido:** [1. Antes de empezar](#1-antes-de-empezar) · [2. Entrar y cambiar de usuario](#2-entrar-y-cambiar-de-usuario) · [3. Mesero](#3-mesero) · [4. Caja](#4-caja) · [5. Cocina](#5-cocina) · [6. Gerente](#6-gerente) · [7. Administrador](#7-administrador) · [8. Sin internet](#8-sin-internet) · [9. Problemas frecuentes](#9-problemas-frecuentes) · [10. Guía para QA](#10-guía-para-qa)

---

## 1. Antes de empezar

- Mise se abre en el navegador (Chrome en Android, tablet o PC; Safari en iPhone) con la dirección que les dio RENGO, por ejemplo `https://pos.turestaurante.com`. Se puede **instalar como app**: en el menú del navegador, "Instalar app" o "Agregar a la pantalla de inicio".
- Cada persona tiene su **usuario** y su **PIN** de 4 a 6 dígitos (y una contraseña). El PIN es personal: todo lo que hagas queda a tu nombre.
- Lo que ves depende de tu **rol** (Mesero, Cajero, Cocina, Gerente, Administrador). Si algo te pide **🔑 autorización**, una persona con permiso (normalmente el gerente) pone su PIN en tu pantalla.
- Arriba siempre ves: el área en la que estás, el **estado de la conexión** (verde "En línea", amarillo "Inestable", rojo "Sin conexión"), quién está usando el equipo y el botón para salir o cambiar de usuario.

## 2. Entrar y cambiar de usuario

![Pantalla de entrar](img/manual/01-entrar.png)

1. Escribe tu **usuario**.
2. Elige **PIN** (lo normal en el restaurante) o **Contraseña**.
3. Toca tu PIN en el teclado y **Entrar**.

El equipo recuerda si se usa con PIN. La primera vez que alguien entra en un equipo, este queda registrado solo; su pantalla de inicio sale del rol de quien entra (mesero → mesas, cajero → caja, cocina → pedidos, gerente/administrador → administración).

**Equipos compartidos (caja, cocina, administración):** el botón de arriba dice **"Cambiar usuario"**. Úsalo al terminar tu turno o cuando otra persona toma la caja; no hace falta cerrar nada más.
**Celular del mesero:** el botón dice **"Salir"**.

- Si tienes acciones guardadas sin enviar (por falta de internet), te avisa: no se pierden y se enviarán a tu nombre.
- **5 PIN equivocados** bloquean la cuenta 15 minutos.
- **Sin internet**, en la caja o en un equipo de administración se puede entrar con usuario + PIN (el equipo lo valida). En el celular del mesero no: espera a que vuelva o entra en la caja.

## 3. Mesero

### 3.1 Mapa de mesas

![Mapa de mesas](img/manual/02-mapa.png)

- **Mis mesas / Todas:** arriba eliges ver solo tus mesas (más las libres) o todas.
- **Zonas** en pestañas (Salón, Terraza…), con cuántas están ocupadas. Una campana en la pestaña indica que ahí hay una mesa lista para entregar.
- Cada mesa dice su **estado con ícono y texto**:

| Se ve | Significa |
|---|---|
| Borde punteado, "Libre" | Libre (dice cuántos lugares tiene) |
| Verde con campana, "Lista para entregar" | La cocina terminó un pedido: ve por él |
| Borde amarillo, "En cocina" | Hay pedidos en preparación |
| "Pre-cuenta impresa" | Ya pidieron la cuenta |
| "Ocupada" | Comiendo, sin pedidos pendientes |
| Candado, "Bloqueada" | No se puede usar |
| "Unida a 5" | Está unida a otra mesa |

- En las ocupadas ves **cuántas personas**, **cuánto falta cobrar** y **cuánto llevan** (⏳ a los 60 min; ⚠ "DEMORA" a los 90 min).
- Si una mesa lista está en otra zona, aparece un aviso verde arriba con "Ver".

**Abrir una mesa:** tócala, elige cuántas personas y **Abrir**. **Para llevar:** botón "Para llevar" arriba (puedes poner el nombre del cliente).

### 3.2 Tomar el pedido

![Tomar pedido](img/manual/03-pedido.png)

1. En la mesa toca **Tomar pedido**.
2. Busca con el **buscador** (no importan los acentos: "cafe" encuentra "Café") o elige la **categoría**.
3. Toca un producto para agregarlo (un toque). Si ya está en la ronda, verás cuántos lleva.
4. Si el producto tiene **opciones**, se abre una ventana: primero las **obligatorias** ("Elige 1"); al elegir pasa sola a la siguiente. Puedes cambiar la cantidad y escribir una **nota** o tocar una nota rápida ("Sin cebolla", "Sin hielo"…). Luego **Agregar**.

   ![Opciones](img/manual/04-opciones.png)

5. Abajo ves la **ronda** (cantidad y total). Tócala para revisarla o quitar algo.
6. **Enviar a cocina.** Se imprime la comanda (o se muestra en la pantalla de cocina). Un segundo toque no duplica el pedido.

- Un producto **agotado** se ve tachado con "AGOTADO". Según la regla del restaurante te pide confirmar, autorización 🔑 o no deja enviarlo.
- Las rondas siguientes salen como **ADICIONAL** en la comanda.
- Para **cancelar algo ya enviado**: en la mesa, sobre el ítem, "Cancelar" → motivo → 🔑 si tu rol no puede.

### 3.3 Entregar

Cuando la mesa se pone verde ("Lista para entregar"), lleva el pedido y en la mesa toca **Marcar entregado**. Si el restaurante no usa pantalla de cocina, puedes marcar entregado desde que se envía.

### 3.4 Cuentas, dividir y pre-cuenta

![Cuentas](img/manual/11-cuentas.png)

- En la mesa, **Cuentas**. Para dividir: **Nueva cuenta**, marca los ítems (toca la fila) y muévelos. Puedes separar 1 de "3 × Cerveza".
- **Pre-cuenta:** imprime el detalle con la propina sugerida. La mesa queda como "Pre-cuenta impresa".
- **Descuento** (si el restaurante lo usa): elige motivo y porcentaje; si pasa tu límite, pide 🔑.
- Otras acciones de la mesa: **Trasladar** (a otra mesa libre), **Unir** (con otra ocupada) y **Transferir** (a otro mesero).

### 3.5 Cobrar

![Cobrar](img/manual/05-cobro.png)

1. En la cuenta, **Cobrar**.
2. **Propina** (si está activa): viene la sugerida (10 %); puedes elegir 0 %, 15 % u "Otro". Es voluntaria.
3. **Forma de pago:** Efectivo, Tarjeta o Transferencia.
   - **Efectivo:** escribe lo que te dieron o toca **Exacto**. El **vuelto** se ve en grande.
   - **Tarjeta / transferencia:** pon la referencia si se pide (por ejemplo los 4 últimos dígitos). No puede pasar del total.
   - **Pago mixto:** "Dividir en otro pago".
4. **Datos del recibo:** NIT o "CF".
5. **Cobrar Q…** Se imprime el recibo. Cuando todas las cuentas están pagadas, la mesa queda libre.

El efectivo que cobra un mesero entra al turno de la caja principal.

## 4. Caja

![Caja](img/manual/06-caja.png)

- **Abrir turno** (solo con internet): elige la caja y escribe el fondo inicial.
- **Por cobrar** (izquierda): todas las mesas y para llevar abiertas, con mesero, tiempo y **monto pendiente**. Las que **pidieron cuenta** van primero con su etiqueta. Toca **Cobrar** y sigue los pasos de 3.5.
- **Turno** (derecha): fondo, cobros en efectivo, depósitos, retiros y el efectivo esperado (o "corte a ciegas" si el restaurante cuenta sin verlo).
- **Retiro / Depósito:** monto, motivo y nota; si tu rol no puede, pide 🔑. Se imprime un comprobante.
- **Pagadas hoy:** plegada abajo; ábrela para buscar por folio o mesa y **Reabrir** una cuenta pagada en efectivo del mismo día (para corregirla). Las pagadas con tarjeta no se reabren.
- **Cobrar pre-cuenta QR:** sin internet, escanea el QR de la pre-cuenta del mesero para cobrarla.
- **Capturar comanda de papel:** cuando se trabajó en papel, pasa la comanda al sistema con su hora.

### 4.1 Corte de caja

![Corte](img/manual/07-corte.png)

1. **Hacer corte.**
2. Cuenta **billetes y monedas** por denominación; el total se suma solo.
3. Abajo ves el resultado: **Cuadra**, **Faltan Q…** o **Sobran Q…**. Si no cuadra, escribe un comentario.
4. **Cerrar turno e imprimir corte.**

Sin internet el corte queda **provisional** y se confirma solo al volver la conexión; si cambia el esperado, el gerente lo revisa en Conflictos.

## 5. Cocina

![Cocina](img/manual/08-cocina.png)

1. Al empezar toca **Activar sonido** (el navegador lo pide una vez).
2. Los pedidos aparecen solos, **el más viejo primero**. Arriba de cada uno: estado y tiempo — **A tiempo**, **Atención** (desde 5 min) y **Atrasado** (desde 10 min); el restaurante puede cambiar estos tiempos.
3. **Aceptar** cuando empiezas a prepararlo.
4. Toca un **ítem** cuando está listo (se marca con ✓), o **Pedido listo** para todo. El mesero ve la mesa en verde.
5. A la derecha: **Todo el día** (cuántas unidades de cada producto hay pendientes) y **Listos para entregar**. Si marcaste listo por error, **Regresar a preparación** o **Recuperar último**.
6. Un ítem cancelado se ve **tachado con "CANCELADO"**.
7. **Escanear comanda:** sin internet, escanea el QR de la comanda que te muestra el mesero.

## 6. Gerente

![Inicio del gerente](img/manual/09-inicio-gerente.png)

- **Reportes › Hoy:** ventas, ticket promedio, cubiertos y órdenes comparados con el mismo día de la semana pasada; mesas abiertas, en cocina, tiempos promedio, cancelaciones, descuentos, reaperturas, propinas, cobros por método y lo más vendido.
- **Reportes › Reportes:** el catálogo (ventas por día, producto, mesero, método de pago, turnos, propinas, cancelaciones, descuentos, tiempos de cocina, costos, conexión…). Elige el periodo y los filtros; **Exportar** a CSV o Excel.
- **Autorizar 🔑:** cuando otra persona lo pide, escribe tu PIN en su pantalla. Queda registrado quién pidió y quién autorizó.
- **Administración › Conflictos:** lo que no pudo unirse solo después de trabajar sin internet (mesa abierta dos veces, cobro doble, corte diferente…). Revisa y marca **Aceptado** o **Descartado** con una nota.

## 7. Administrador

![Menú](img/manual/10-menu.png)

En **Administración** (menú a la izquierda; "Menú" lo abre):

| Sección | Para qué |
|---|---|
| Restaurante | Nombre, NIT, logo, zona horaria, hora de corte del día, **tema de color** (6 temas) o color propio, propinas, descuentos, reglas de agotado, tiempos de cocina y sonido |
| Menú | Categorías, productos (precio, foto: pegar con Ctrl+V o arrastrar), modificadores, combos, **Se agotó / Hay de nuevo** |
| Mesas | Zonas y mesas (capacidad, forma), bloquear o dar de baja |
| Insumos y Costeo | Insumos con costo, recetas y precio sugerido |
| Cajas | Cajas del restaurante, caja principal, fondo fijo o variable, conteo por denominación |
| Tickets | Encabezado y pie de comanda, pre-cuenta, recibo y corte (80 o 58 mm) |
| Métodos de pago y Motivos | Formas de pago y motivos de cancelación, descuento, retiro y depósito |
| Usuarios y Roles | Personas, su PIN y roles; qué puede hacer cada rol y su tope de descuento |
| Dispositivos | Equipos registrados; renombrar o **revocar** uno perdido |
| Conflictos | Ver §6 |

Los cambios llegan a los demás equipos en segundos, sin reiniciar nada.

## 8. Sin internet

- Arriba se ve **"Sin conexión"** en rojo y una franja: *"Sin internet: puedes tomar pedidos y cobrar; abrir turno, reportes y configuración esperan a que vuelva."*
- **Sí se puede:** abrir mesas y para llevar, tomar pedidos (folio temporal, la comanda se imprime en la impresora del equipo), dividir, pre-cuenta, cobrar, retiros y depósitos, corte provisional, cocina con lo que ya tenía o escaneando la comanda por QR, cambiar de usuario en la caja.
- **No se puede:** abrir turno, reabrir cuentas, reportes, cambiar configuración, mover mesas de otro equipo.
- Cada acción guardada suma a **"N acciones sin enviar"**. Al volver el internet se envían **solas y en orden**, a nombre de quien las hizo. No cierres el navegador ni borres sus datos mientras haya pendientes (avisa si lo intentas).
- Si alguna no se pudo aplicar (por ejemplo, otro ya cobró esa cuenta), aparece en la lista con su motivo y el gerente la ve en Conflictos.
- **Si también falla el equipo:** sigue en papel con el talonario y después pasa cada comanda con "Capturar comanda de papel" en la caja (Docs/09 §10).

## 9. Problemas frecuentes

| Problema | Qué hacer |
|---|---|
| "Cuenta bloqueada" | Esperar 15 minutos o que el administrador revise el usuario |
| Me pide 🔑 | Tu rol no tiene ese permiso: llama al gerente para que ponga su PIN |
| No imprime | Revisa papel y encendido de la impresora; reimprime desde la mesa o la caja. Sin impresora, se muestra en pantalla |
| No suena la cocina | Toca "Activar sonido" y sube el volumen del equipo |
| "Sin conexión" y no entra nadie en el celular | Sin internet solo la caja recibe a otra persona; espera o usa la caja |
| "N acciones sin enviar" no baja | Revisa el internet; si sigue, avisa al gerente (no borres datos del navegador) |
| La mesa sale ocupada por otro | Pídele al gerente transferirla o que autorice con 🔑 |

## 10. Guía para QA

1. **Ambiente:** con `backend/.env` apuntando a una base de pruebas, `pnpm --filter @mise/backend seed:demo` (30 días de datos + estado en vivo; ver Docs/14 §0). Frontend en `pnpm --filter @mise/frontend dev` y backend en `pnpm --filter @mise/backend dev`.
2. **Usuarios** (contraseña `demo-1234`): `maria` 2222 Gerente · `carlos` 3333 Cajero · `ana` 1111 y `luis` 4444 Meseros · `cocina` 5555 Cocina · `dev` 0000 Administrador.
3. **Equipos:** usa ventanas o perfiles de navegador distintos para cada persona (cada uno es un "equipo"). Para el celular, las herramientas de desarrollo a 390 × 844. Para cortar internet: "Offline" en la pestaña Red o desconectar el Wi-Fi.
4. **Casos:** Docs/14 §10 (QA-001 a QA-124) por rol, más §4 (falla de red) y §8 (operación). Marca cada caso ✅/❌ con fecha, equipo y evidencia (captura).
5. **Automáticas:** `pnpm verify` (657 pruebas al 2026-12-17), `pnpm e2e` (Playwright de punta a punta, doc 14 §11.1) y la carga con k6 (doc 14 §11.2). Staging simulado: `scripts/probar-staging-docker.sh` (76 verificaciones).
6. **Reportar un error:** pasos exactos, usuario, equipo y tamaño de pantalla, lo esperado contra lo que pasó, captura, hora, y si había internet. Si la barra dice "acciones sin enviar", anota el número.

## 11. Cómo se genera el manual en PDF

El PDF sale de `Docs/manual/` (doc 19): `manual.html` (el texto, con una `<figure data-captura="…">` por imagen), `generar-manual.mjs` (capturas) y `pdf.mjs` (armado). Las capturas se toman con Chrome instalado y `playwright-core` sobre una base de demo aparte; los números sobre los botones se ponen en la página antes de cada foto y sus textos quedan en `capturas/leyendas.json`.

1. **Base de demo aparte** (`mise_manual` en el PostgreSQL de Docker): crearla y migrarla, y desde `backend/` con su `.env` apuntando a ella correr `pnpm seed:demo --dias 30 --si --libres 1,2,4` (las mesas 1, 2 y 4 quedan libres porque las escenas las abren). Luego la licencia en `PRO_FEL` con todos los módulos y 30 equipos, y el nombre "La Fonda de Doña Rosa" en `client_settings` (restaurante de ejemplo).
2. **Servidores:** el backend con esa base en el puerto 3295 (`FEL_PROVIDER=mock`) y el frontend con `MISE_API_PORT=3295 npx vite --port 5295` (o `node Docs/manual/generar-manual.mjs servidor`).
3. **Capturas:** `node Docs/manual/generar-manual.mjs capturas` (unos 8 minutos). Las escenas cambian datos (abren mesas, cobran, hacen el corte) y van en orden: se corren **una vez** sobre la base recién llenada. Para repetir una sola: `--solo cocina,caja`.
4. **PDF:** `node Docs/manual/generar-manual.mjs pdf` → `Docs/manual/Manual-de-uso-Mise.pdf`. Imprime cada capítulo aparte para saber en qué página empieza y llenar el índice.

**Lo que no sale en imágenes:** el lector de QR (la cámara del navegador de pruebas sale en negro; se explica con texto) y las respuestas del asistente de IA (el servidor de demo no tiene clave del proveedor: se muestra su estado real, "no configurado"). Si cambia una pantalla, se ajusta su escena en `generar-manual.mjs` y se vuelven a sacar capturas y PDF.

