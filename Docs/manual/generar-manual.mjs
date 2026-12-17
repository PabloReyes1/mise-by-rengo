#!/usr/bin/env node
// Genera el manual de uso de Mise (Docs/20 §"Cómo se genera"):
//   1. capturas: abre la app con Chrome (playwright-core), entra con los usuarios de demo,
//      recorre cada pantalla, pone los números sobre los botones y guarda las imágenes en
//      Docs/manual/capturas/ junto con sus leyendas (capturas/leyendas.json).
//   2. pdf: abre manual.html, pone cada captura con su tabla de botones, arma el índice con el
//      número de página y lo imprime en A4 (Docs/manual/Manual-de-uso-Mise.pdf).
//
// Uso (desde la raíz del repositorio):
//   node Docs/manual/generar-manual.mjs servidor            vite en 5295 con /api hacia 3295
//   node Docs/manual/generar-manual.mjs capturas [--solo a,b] [--url http://localhost:5295]
//   node Docs/manual/generar-manual.mjs pdf
//
// Las capturas cambian datos (abren mesas, cobran, hacen el corte): se corren UNA vez, en orden,
// sobre una base recién llenada con `pnpm --filter @mise/backend seed:demo` y la licencia
// PRO_FEL con el módulo ai (ver Docs/20). Nunca contra la base de un cliente.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '../..');
const CAPTURAS = join(AQUI, 'capturas');
const LEYENDAS = join(CAPTURAS, 'leyendas.json');
const require = createRequire(join(RAIZ, 'package.json'));

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:5295' },
    api: { type: 'string', default: 'http://127.0.0.1:3295' },
    solo: { type: 'string' },
  },
});
const BASE = values.url;

// ── Viewports (Docs/20): celular del mesero, caja/administración y cocina ──────────────────
const CELULAR = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const ESCRITORIO = { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1.5 };
const COCINA = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };

// Usuarios de demo (Docs/14 §0)
const PIN = { ana: '1111', luis: '4444', carlos: '3333', maria: '2222', cocina: '5555', dev: '0000' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Navegador ──────────────────────────────────────────────────────────────────────────────
let browser;
/** Un contexto (equipo) por persona y tamaño, reutilizado en toda la corrida. */
const equipos = new Map();
async function equipo(usuario, tipo) {
  const clave = `${usuario}:${tipo === CELULAR ? 'cel' : tipo === COCINA ? 'kds' : 'pc'}`;
  if (equipos.has(clave)) return equipos.get(clave);
  const ctx = await browser.newContext({
    ...tipo,
    locale: 'es-GT',
    timezoneId: 'America/Guatemala',
    permissions: ['clipboard-read'],
  });
  const page = await ctx.newPage();
  await page.goto(BASE + '/entrar');
  if (usuario) await entrar(page, usuario);
  const e = { ctx, page };
  equipos.set(clave, e);
  return e;
}

async function entrar(page, usuario) {
  await page.getByLabel('Usuario').fill(usuario);
  await page.getByRole('radio', { name: 'PIN' }).click();
  await teclearPin(page, PIN[usuario]);
  await page.getByRole('button', { name: /^Entrar/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/entrar'));
  await quieto(page);
}

async function teclearPin(page, pin, dentro = page) {
  for (const d of pin) await dentro.getByRole('button', { name: d, exact: true }).click();
}

/** Espera a que la red y las animaciones se calmen. */
async function quieto(page, ms = 700) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(ms);
}

async function ir(page, ruta) {
  await page.goto(BASE + ruta);
  await quieto(page, 1000);
}

const boton = (page, nombre, exact = false) =>
  page.getByRole('button', { name: nombre, exact }).first();

// ── Marcas numeradas ───────────────────────────────────────────────────────────────────────
// Círculo primary (#243A35) con número blanco y aro blanco de 2 px, junto al control.
const MARCA_CSS = `
  .mise-marca{position:fixed;z-index:2147483647;width:26px;height:26px;border-radius:999px;
    background:#243A35;color:#fff;font:700 14px/26px 'Source Sans 3',system-ui,sans-serif;
    text-align:center;box-shadow:0 0 0 2px #fff,0 2px 6px rgba(0,0,0,.35);pointer-events:none}`;

/**
 * Pone las marcas. Cada marca: { el: Locator, t: 'Título', d: 'Qué hace', lado?: 'izq'|'der'|
 * 'arriba'|'abajo'|'esquina'|'dentro' }. Devuelve la leyenda numerada.
 */
async function marcar(page, todas) {
  let marcas;
  const cajas = [];
  marcas = [];
  for (const m of todas) {
    if (m.opcional && !(await m.el.first().isVisible().catch(() => false))) continue;
    marcas.push(m);
  }
  for (const m of marcas) {
    const el = m.el.first();
    await el.waitFor({ state: 'visible', timeout: 8000 });
    const b = await el.boundingBox();
    if (!b) throw new Error(`Sin caja para la marca "${m.t}"`);
    cajas.push({ ...b, lado: m.lado ?? 'esquina', dx: m.dx ?? 0, dy: m.dy ?? 0 });
  }
  await page.evaluate(
    ({ cajas, css }) => {
      document.querySelectorAll('.mise-marca,#mise-marca-css,#mise-marcas').forEach((n) => n.remove());
      const style = document.createElement('style');
      style.id = 'mise-marca-css';
      style.textContent = css;
      document.head.append(style);
      // Capa en el "top layer" (popover) para quedar encima de los <dialog> abiertos
      const capa = document.createElement('div');
      capa.id = 'mise-marcas';
      capa.setAttribute('popover', 'manual');
      capa.style.cssText =
        'position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;pointer-events:none;overflow:visible';
      document.body.append(capa);
      capa.showPopover();
      const W = window.innerWidth;
      const H = window.innerHeight;
      const R = 13;
      cajas.forEach((c, i) => {
        let x;
        let y;
        switch (c.lado) {
          case 'izq': x = c.x - 2 * R - 4; y = c.y + c.height / 2 - R; break;
          case 'der': x = c.x + c.width + 4; y = c.y + c.height / 2 - R; break;
          case 'arriba': x = c.x + c.width / 2 - R; y = c.y - 2 * R - 4; break;
          case 'abajo': x = c.x + c.width / 2 - R; y = c.y + c.height + 4; break;
          case 'dentro': x = c.x + 6; y = c.y + c.height / 2 - R; break;
          case 'dentro-der': x = c.x + c.width - 2 * R - 6; y = c.y + c.height / 2 - R; break;
          default: x = c.x - R + 4; y = c.y - R + 4; // esquina superior izquierda
        }
        x = Math.max(3, Math.min(W - 2 * R - 3, x + c.dx));
        y = Math.max(3, Math.min(H - 2 * R - 3, y + c.dy));
        const n = document.createElement('div');
        n.className = 'mise-marca';
        n.textContent = String(i + 1);
        n.style.left = `${x}px`;
        n.style.top = `${y}px`;
        capa.append(n);
      });
    },
    { cajas, css: MARCA_CSS },
  );
  return marcas.map((m, i) => ({ n: i + 1, t: m.t, d: m.d }));
}

async function quitarMarcas(page) {
  await page.evaluate(() => document.querySelectorAll('#mise-marcas').forEach((n) => n.remove()));
}

const leyendas = existsSync(LEYENDAS) ? JSON.parse(readFileSync(LEYENDAS, 'utf8')) : {};
/**
 * Guarda la captura `nombre`.png con sus marcas. `opciones.recorte` = { x, y, width, height }
 * o un Locator (se recorta a su caja con un margen).
 */
async function foto(page, nombre, marcas = [], opciones = {}) {
  await page.mouse.move(0, 0).catch(() => {});
  await sleep(opciones.espera ?? 400);
  const leyenda = await marcar(page, marcas);
  let clip;
  if (opciones.recorte && typeof opciones.recorte.boundingBox === 'function') {
    const b = await opciones.recorte.first().boundingBox();
    const m = opciones.margen ?? 16;
    const vp = page.viewportSize();
    const x = Math.max(0, b.x - m);
    const y = Math.max(0, b.y - m);
    clip = {
      x,
      y,
      width: Math.min(vp.width - x, b.width + 2 * m),
      height: Math.min(vp.height - y, b.height + 2 * m),
    };
  } else if (opciones.recorte) clip = opciones.recorte;
  await page.screenshot({ path: join(CAPTURAS, `${nombre}.png`), ...(clip ? { clip } : {}), animations: 'disabled', caret: 'hide' });
  await quitarMarcas(page);
  leyendas[nombre] = { marcas: leyenda };
  writeFileSync(LEYENDAS, JSON.stringify(leyendas, null, 2) + '\n');
  console.log(`  ✓ ${nombre} (${leyenda.length} marcas)`);
}

// ── Escenas ──────────────────────────────────────────────────────────────────────────────
// Cada escena deja la app lista para la siguiente: el orden importa.
const ESCENAS = [];
const escena = (nombre, fn) => ESCENAS.push({ nombre, fn });

escena('entrar', async () => {
  const ctx = await browser.newContext({ ...CELULAR, locale: 'es-GT' });
  const page = await ctx.newPage();
  await ir(page, '/entrar');
  await page.getByLabel('Usuario').fill('ana');
  await foto(page, '02-entrar-contrasena', [
    { el: page.getByLabel('Usuario'), t: 'Usuario', d: 'Escribe tu usuario (el que te dio el administrador).' },
    { el: page.getByRole('radio', { name: 'Contraseña' }), t: 'Contraseña', d: 'Entrar con tu contraseña. Se usa la primera vez o en la computadora de la oficina.' },
    { el: page.getByRole('radio', { name: 'PIN' }), t: 'PIN', d: 'Entrar con tu PIN de 4 a 6 números. Es lo normal en el restaurante.' },
    { el: boton(page, 'Entrar'), t: 'Entrar', d: 'Se activa cuando llenaste todo.', lado: 'izq', dx: 30 },
  ]);
  await page.getByRole('radio', { name: 'PIN' }).click();
  await teclearPin(page, '11');
  await foto(page, '02-entrar-pin', [
    { el: page.getByRole('radio', { name: 'PIN' }), t: 'PIN', d: 'Modo PIN elegido. El equipo lo recuerda para la próxima vez.' },
    { el: page.getByRole('button', { name: '5', exact: true }), t: 'Teclado', d: 'Toca tus números. Los puntos de arriba muestran cuántos llevas, sin enseñar el PIN.', lado: 'izq' },
    { el: page.getByRole('button', { name: /borrar/i }), t: 'Borrar', d: 'Quita el último número.', lado: 'arriba' },
    { el: boton(page, 'Entrar'), t: 'Entrar', d: 'Entra con el PIN escrito.', lado: 'izq', dx: 30 },
  ]);
  await ctx.close();
});

escena('barra', async () => {
  const { page } = await equipo('carlos', ESCRITORIO);
  const barra = page.locator('header').first();
  await foto(page, '03-barra-caja', [
    { el: barra.locator('p').first(), t: 'Restaurante', d: 'El nombre del restaurante.', lado: 'abajo' },
    { el: barra.locator('h1'), t: 'Área', d: 'En qué parte de Mise estás: Mesero, Caja, Cocina, Reportes o Administración.', lado: 'abajo' },
    { el: page.getByRole('status').filter({ hasText: /línea|conexión|Inestable/ }).or(page.getByText('En línea')).first(), t: 'Conexión', d: 'Verde «En línea», amarillo «Inestable» o rojo «Sin conexión». Siempre con ícono y texto.', lado: 'abajo' },
    { el: barra.getByText('Carlos', { exact: false }).first(), t: 'Quién usa el equipo', d: 'Todo lo que se haga queda a nombre de esta persona.', lado: 'abajo' },
    { el: boton(page, 'Cambiar usuario'), t: 'Cambiar usuario', d: 'En equipos compartidos (caja, cocina, oficina): sale tu sesión para que entre otra persona.', lado: 'abajo' },
  ], { recorte: { x: 0, y: 0, width: 1366, height: 96 } });
  const cel = await equipo('ana', CELULAR);
  const barraCel = cel.page.locator('header').first();
  await foto(cel.page, '03-barra-celular', [
    { el: barraCel.locator('h1'), t: 'Área', d: 'En el celular se ve solo el área.', lado: 'abajo' },
    { el: cel.page.getByText('En línea').first(), t: 'Conexión', d: 'Estado del internet.', lado: 'abajo' },
    { el: barraCel.getByRole('img'), t: 'Tus iniciales', d: 'Quién tiene la sesión abierta.', lado: 'abajo' },
    { el: boton(cel.page, 'Salir'), t: 'Salir', d: 'El celular es tuyo: al terminar el turno, sales.', lado: 'abajo' },
  ], { recorte: { x: 0, y: 0, width: 390, height: 92 } });
});

escena('mesero-mapa', async () => {
  const { page } = await equipo('ana', CELULAR);
  await ir(page, '/mesero');
  await foto(page, '04-mapa', [
    { el: boton(page, 'Para llevar'), t: 'Para llevar', d: 'Abre una orden para llevar (con el nombre del cliente si quieres).' },
    { el: page.getByRole('radio', { name: /Mis mesas/ }), t: 'Mis mesas', d: 'Solo tus mesas y las libres. El número dice cuántas tienes.' },
    { el: page.getByRole('radio', { name: /Todas/ }), t: 'Todas', d: 'Todas las mesas del restaurante, también las de otros meseros.' },
    { el: page.getByRole('button', { name: /^Salón/ }), t: 'Zonas', d: 'Una pestaña por zona (Salón, Terraza…) con ocupadas / total. Una campana avisa que ahí hay una mesa lista.' },
    { el: page.getByRole('button', { name: /^Mesa 1,/ }), t: 'Mesa libre', d: 'Borde punteado, «Libre» y cuántos lugares tiene. Tócala para abrirla.' },
    { el: page.getByRole('button', { name: /^Mesa \w+, (?!Libre)/ }), t: 'Mesa ocupada', d: 'Estado con ícono y texto, personas, cuánto falta cobrar, cuánto tiempo lleva y «Tuya» si es tuya.' },
  ]);
  await page.getByRole('radio', { name: /Todas/ }).click();
  await quieto(page);
  await foto(page, '04-mapa-todas', []);
  await page.getByRole('radio', { name: /Mis mesas/ }).click();
});

/** La ventana 🔑: elige a quien autoriza y teclea su PIN (María, gerente). */
async function autorizar(page, foto1) {
  const dlg = page.getByRole('dialog', { name: 'Autorización necesaria' });
  await dlg.waitFor({ timeout: 8000 });
  await sleep(400);
  if (foto1) await foto(page, foto1, [
    { el: dlg.getByRole('heading', { name: 'Autorización necesaria' }), t: 'Qué se pide', d: 'La ventana dice qué acción necesita permiso.', lado: 'izq', dx: 24 },
    { el: dlg.getByRole('button', { name: /María/ }), t: '¿Quién autoriza?', d: 'Toca el nombre de la persona con permiso (normalmente el gerente).' },
  ]);
  await dlg.getByRole('button', { name: /María/ }).first().click();
  await sleep(300);
  await teclearPin(page, '2222', dlg);
  await sleep(300);
  if (foto1) await foto(page, `${foto1}-pin`, [
    { el: dlg.getByText(/escribe tu PIN/), t: 'Su PIN', d: 'Esa persona escribe su PIN en tu pantalla. Solo se ven puntos.', lado: 'abajo' },
    { el: dlg.getByRole('button', { name: 'Autorizar' }), t: 'Autorizar', d: 'Hace la acción. Queda registrado quién la pidió y quién la autorizó.', lado: 'dentro' },
    { el: dlg.getByRole('button', { name: /otra persona/ }), t: 'Elegir a otra persona', d: 'Si te equivocaste de nombre.', lado: 'dentro' },
  ]);
  await dlg.getByRole('button', { name: 'Autorizar' }).click();
  await quieto(page, 1200);
}

escena('mesero-abrir', async () => {
  const { page } = await equipo('ana', CELULAR);
  await ir(page, '/mesero');
  await page.getByRole('button', { name: /^Mesa 1,/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: /uno más/ }).click();
  await foto(page, '05-abrir-mesa', [
    { el: dlg.getByRole('button', { name: /uno menos/ }), t: 'Menos', d: 'Quita una persona.' },
    { el: dlg.locator('input').first(), t: 'Personas', d: 'Cuántas personas se sientan. También puedes escribir el número.' },
    { el: dlg.getByRole('button', { name: /uno más/ }), t: 'Más', d: 'Agrega una persona.' },
    { el: dlg.getByRole('button', { name: 'Abrir mesa' }), t: 'Abrir mesa', d: 'La mesa queda a tu nombre y pasa a «Ocupada».', lado: 'abajo' },
  ]);
  await dlg.getByRole('button', { name: 'Abrir mesa' }).click();
  await quieto(page, 1200);
  await foto(page, '05-mesa-abierta', [
    { el: page.getByRole('link', { name: 'Mesas' }), t: 'Mesas', d: 'Regresa al mapa.' },
    { el: page.getByRole('heading', { level: 2 }).first(), t: 'La mesa', d: 'Número, a qué hora se abrió y quién la atiende.', lado: 'der' },
    { el: page.getByRole('button', { name: /Comensales: uno más/ }), t: 'Comensales', d: 'Corrige cuántas personas hay en la mesa.' },
    { el: boton(page, 'Tomar pedido'), t: 'Tomar pedido', d: 'Abre el menú para pedir.', lado: 'dentro' },
  ]);
});

escena('mesero-pedido', async () => {
  const { page } = await equipo('ana', CELULAR);
  await boton(page, 'Tomar pedido').click();
  await quieto(page);
  await foto(page, '06-pedido', [
    { el: page.getByRole('link', { name: /Volver a/ }), t: 'Volver', d: 'Regresa a la mesa sin enviar. Lo que llevas en la ronda se guarda.' },
    { el: page.getByPlaceholder('Buscar producto'), t: 'Buscador', d: 'Escribe parte del nombre. No importan los acentos: «cafe» encuentra «Café».' },
    { el: page.getByRole('button', { name: 'Entradas', exact: true }), t: 'Categorías', d: 'Desliza a los lados para ver todas. La flecha de la derecha muestra las que no caben.' },
    { el: page.getByRole('button', { name: /^Guacamol con totopos/ }), t: 'Producto', d: 'Un toque lo agrega a la ronda. Si tiene opciones, se abre una ventana.' },
    { el: page.getByRole('button', { name: /^Dobladas de loroco/ }), t: '«Eliges opciones»', d: 'Este producto tiene opciones (tamaño, término, extras…).', lado: 'dentro-der' },
    { el: page.getByRole('button', { name: /^Ver la ronda/ }), t: 'La ronda', d: 'Cuántos productos llevas y el total. Tócala para revisar.' },
    { el: boton(page, 'Enviar a cocina'), t: 'Enviar a cocina', d: 'Manda la ronda a cocina. Se activa cuando hay algo en la ronda.' },
  ]);
  await page.getByPlaceholder('Buscar producto').fill('cafe');
  await quieto(page, 500);
  await foto(page, '06-buscar', [
    { el: page.getByPlaceholder('Buscar producto'), t: 'Buscar', d: 'Muestra los productos de todas las categorías que coinciden.' },
  ]);
  await page.getByPlaceholder('Buscar producto').fill('');
  await page.getByRole('button', { name: 'Platos fuertes', exact: true }).click();
  await page.getByRole('button', { name: /^Lomito en salsa/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await sleep(500);
  await foto(page, '07-opciones-obligatorias', [
    { el: dlg.getByText(/Elige 1|Obligatori/).first(), t: 'Obligatorio', d: 'Primero salen los grupos que hay que elegir. Al elegir, pasa solo al siguiente.', lado: 'arriba' },
    { el: dlg.getByRole('radio').first(), t: 'Opción', d: 'Toca la opción. Si cambia el precio, se ve a la derecha.' },
    { el: dlg.getByRole('button', { name: /^Agregar/ }), t: 'Agregar', d: 'Se activa cuando eliges lo obligatorio.', lado: 'dentro' },
  ]);
  await dlg.getByRole('radio').nth(1).click();
  await sleep(600);
  await dlg.getByRole('checkbox').first().click().catch(async () => dlg.getByRole('radio').first().click());
  await sleep(600);
  await dlg.getByRole('button', { name: 'Sin cebolla' }).click();
  await sleep(300);
  await foto(page, '07-opciones-nota', [
    { el: dlg.getByRole('button', { name: /Cantidad: uno más/ }), t: 'Cantidad', d: 'Cuántos iguales (con las mismas opciones).' },
    { el: dlg.getByLabel('Nota para cocina'), t: 'Nota para cocina', d: 'Escribe algo especial. Sale en la comanda.' },
    { el: dlg.getByRole('button', { name: 'Sin cebolla' }), t: 'Notas rápidas', d: 'Un toque agrega la nota sin escribir.' },
    { el: dlg.getByRole('button', { name: /^Agregar/ }), t: 'Agregar · precio', d: 'Agrega a la ronda con el precio final.', lado: 'dentro' },
  ]);
  await dlg.getByRole('button', { name: /^Agregar/ }).click();
  await sleep(600);
  // Una limonada (tamaño obligatorio) y un guacamol de un toque
  await page.getByRole('button', { name: 'Bebidas', exact: true }).click();
  await page.getByRole('button', { name: /^Limonada/ }).click();
  await page.getByRole('dialog').getByRole('radio').first().click();
  await sleep(400);
  const agregar = page.getByRole('dialog').getByRole('button', { name: /^Agregar/ });
  if (await agregar.isVisible()) await agregar.click();
  await sleep(400);
  await page.getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: /^Guacamol con totopos/ }).click();
  await sleep(600);
  await foto(page, '08-ronda-barra', [
    { el: page.getByRole('button', { name: /^Guacamol con totopos/ }), t: 'Ya en la ronda', d: 'El producto muestra cuántos llevas.' },
    { el: page.getByRole('button', { name: /^Ver la ronda/ }), t: 'La ronda', d: 'Productos y total de lo que vas a enviar.' },
    { el: boton(page, 'Enviar a cocina'), t: 'Enviar a cocina', d: 'Ya está activo.' },
  ]);
  await page.getByRole('button', { name: /^Ver la ronda/ }).click();
  await sleep(700);
  await foto(page, '08-ronda-detalle', []);
  await page.keyboard.press('Escape');
  await sleep(400);
  await boton(page, 'Enviar a cocina').click();
  await quieto(page, 1500);
  await foto(page, '09-enviado', []);
});

/** Lleva el control al centro de la pantalla (para fotos de pantallas largas). */
async function centrar(loc) {
  await loc.first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await sleep(400);
}

escena('cocina', async () => {
  const { page } = await equipo('cocina', COCINA);
  await ir(page, '/kds');
  const ticket = page.getByRole('article', { name: /^Mesa 1,/ });
  await ticket.waitFor({ timeout: 15000 });
  await foto(page, '10-cocina', [
    { el: boton(page, 'Activar sonido'), t: 'Activar sonido', d: 'Tócalo al empezar el turno: el navegador pide permiso una vez para sonar con cada pedido.', lado: 'abajo' },
    { el: page.getByRole('button', { name: /^Recuperar el último listo/ }), t: 'Recuperar el último', d: 'Si marcaste listo por error, regresa el último pedido a preparación.', lado: 'abajo' },
    { el: boton(page, 'Escanear comanda'), t: 'Escanear comanda', d: 'Sin internet: lee con la cámara el QR que te muestra el mesero.', lado: 'abajo' },
    { el: ticket.getByRole('heading').first(), t: 'Pedido', d: 'Mesa o para llevar, número de orden, mesero y desde cuándo espera. El color y la palabra (A tiempo, Atención, Atrasado) dicen si va tarde.' },
    { el: ticket.getByRole('button', { name: /tocar para marcar listo/ }).first(), t: 'Ítem', d: 'Cantidad, producto, sus opciones y la nota. Tócalo cuando esté listo y se marca con ✓.', lado: 'dentro-der' },
    { el: ticket.getByRole('button', { name: 'Aceptar' }), t: 'Aceptar', d: 'Avisa que ya empezaste a prepararlo.', lado: 'dentro' },
    { el: page.getByRole('heading', { name: /^Todo el día/ }), t: 'Todo el día', d: 'Cuántas unidades de cada producto faltan entre todos los pedidos.', lado: 'izq' },
    { el: page.getByRole('heading', { name: /^Listos para entregar/ }), t: 'Listos para entregar', d: 'Los pedidos que ya terminaste, con «Regresar a preparación».', lado: 'izq' },
  ]);
  await ticket.getByRole('button', { name: 'Aceptar' }).click();
  await quieto(page, 1200);
  await ticket.getByRole('button', { name: /tocar para marcar listo/ }).first().click();
  await quieto(page, 800);
  await foto(page, '10-cocina-aceptado', [
    { el: ticket.getByRole('button', { name: /, listo$/ }).first(), t: 'Ítem listo', d: 'Marcado con ✓. Tócalo otra vez si te equivocaste.', lado: 'dentro-der' },
    { el: ticket.getByRole('button', { name: 'Pedido listo' }), t: 'Pedido listo', d: 'Marca todo el pedido como listo y avisa al mesero.', lado: 'dentro' },
  ], { recorte: ticket, margen: 40 });
  await ticket.getByRole('button', { name: 'Pedido listo' }).click();
  await quieto(page, 1500);
});

escena('mesero-entregar', async () => {
  const { page } = await equipo('ana', CELULAR);
  await ir(page, '/mesero');
  const mesa = page.getByRole('button', { name: /^Mesa 1,/ });
  await foto(page, '11-mesa-lista', [
    { el: mesa, t: 'Lista para entregar', d: 'La cocina terminó: la mesa se pone verde con una campana y el texto «Lista para entregar».' },
  ]);
  await mesa.click();
  await quieto(page);
  const entregar = boton(page, 'Marcar entregado');
  await centrar(entregar);
  await foto(page, '11-entregar', [
    { el: entregar, t: 'Marcar entregado', d: 'Tócalo cuando lleves el pedido a la mesa.', lado: 'dentro' },
  ]);
  await entregar.click();
  await quieto(page, 1200);
});

escena('mesero-mesa', async () => {
  const { page } = await equipo('ana', CELULAR);
  await ir(page, '/mesero');
  await page.getByRole('button', { name: /^Mesa 1,/ }).click();
  await quieto(page);
  const cancelar = page.getByRole('button', { name: /^Cancelar \d+ × Guacamol/ });
  await centrar(page.getByRole('heading', { name: 'Pedidos' }));
  await foto(page, '12-mesa-pedidos', [
    { el: page.getByRole('heading', { name: 'Pedidos' }), t: 'Pedidos', d: 'Cada ronda enviada con su estado (en cocina, listo, entregado) y la hora.', lado: 'der' },
    { el: cancelar, t: 'Cancelar', d: 'Cancela un producto ya enviado. Pide el motivo y, si tu rol no puede, autorización 🔑.', lado: 'izq' },
    { el: boton(page, 'Imprimir comanda'), t: 'Imprimir comanda', d: 'Vuelve a imprimir la comanda de esa ronda.', lado: 'dentro' },
    { el: boton(page, 'Tomar pedido'), t: 'Tomar pedido', d: 'Agrega otra ronda. En la comanda sale como ADICIONAL.', lado: 'dentro' },
  ]);
  const acciones = page.getByRole('heading', { name: 'Acciones de la mesa' });
  await centrar(acciones);
  await foto(page, '12-mesa-acciones', [
    { el: boton(page, 'Cuentas, pre-cuenta y cobro'), t: 'Cuentas, pre-cuenta y cobro', d: 'Dividir la cuenta, imprimir la pre-cuenta, descuentos y cobrar.', lado: 'dentro' },
    { el: boton(page, 'Trasladar'), t: 'Trasladar', d: 'Pasa todo a otra mesa libre.', lado: 'dentro' },
    { el: boton(page, 'Unir mesa'), t: 'Unir mesa', d: 'Junta esta mesa con otra ocupada (una sola cuenta).', lado: 'dentro' },
    { el: boton(page, 'Transferir a otro mesero'), t: 'Transferir', d: 'La mesa pasa a otro mesero (por ejemplo, al cambiar de turno).', lado: 'dentro' },
  ]);
  await boton(page, 'Trasladar').click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await sleep(500);
  await foto(page, '12-trasladar', [
    { el: dlg.getByRole('button', { name: /lugares$/ }).first(), t: 'Mesa libre', d: 'Toca la mesa a la que se pasan. Solo salen las libres, con sus lugares.' },
  ]);
  await page.keyboard.press('Escape');
  await sleep(400);
  // Cancelar un producto ya enviado
  await centrar(cancelar);
  await cancelar.click();
  const can = page.getByRole('dialog');
  await can.waitFor();
  await can.getByRole('radio').nth(1).check();
  await sleep(300);
  await foto(page, '13-cancelar', [
    { el: can.getByRole('radio').first(), t: 'Motivo', d: 'Elige por qué se cancela. Sale en el reporte de cancelaciones.', lado: 'izq', dx: 2 },
    { el: can.locator('input:not([type=radio])').first(), t: 'Nota', d: 'Opcional: algo más que explique la cancelación.', lado: 'arriba' },
    { el: can.getByRole('button', { name: 'Cancelar ítem' }), t: 'Cancelar ítem', d: 'Confirma. Cocina lo ve tachado con «CANCELADO».', lado: 'dentro' },
  ]);
  await can.getByRole('button', { name: 'Cancelar ítem' }).click();
  await sleep(800);
  if (await page.getByRole('dialog', { name: 'Autorización necesaria' }).isVisible()) {
    await autorizar(page, '13-autorizacion');
  } else await quieto(page);
});

escena('mesero-cuentas', async () => {
  const { page } = await equipo('ana', CELULAR);
  await boton(page, 'Cuentas, pre-cuenta y cobro').click();
  await quieto(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  await foto(page, '14-cuentas', [
    { el: page.getByRole('link', { name: 'Volver a la mesa' }), t: 'Volver', d: 'Regresa a la mesa.' },
    { el: boton(page, 'Nueva cuenta'), t: 'Nueva cuenta', d: 'Crea otra cuenta para dividir (por persona o por familia).', lado: 'der' },
    { el: page.getByRole('button', { name: /^Renombrar/ }).first(), t: 'Nombre de la cuenta', d: 'Tócalo para ponerle nombre (ej. «Familia López»).', lado: 'der' },
    { el: page.getByRole('checkbox').first(), t: 'Marcar', d: 'Marca los productos que quieres pasar a otra cuenta.', lado: 'arriba' },
    { el: page.getByRole('button', { name: /^Separar unidades/ }).first(), t: 'Separar', d: 'Separa 1 de «2 × Limonada» para cobrarlas por aparte.', lado: 'izq', opcional: true },
  ]);
  await page.getByRole('checkbox').first().check();
  await sleep(600);
  const mover = page.getByRole('button', { name: /^Mover/ }).first();
  if (await mover.isVisible().catch(() => false)) {
    await centrar(mover);
    await foto(page, '14-mover', [
      { el: page.getByRole('checkbox', { checked: true }).first(), t: 'Marcado', d: 'El producto que vas a mover.', lado: 'abajo' },
      { el: mover, t: 'Mover', d: 'Elige la cuenta de destino y muévelo.', lado: 'dentro' },
    ]);
  }
  await page.getByRole('checkbox').first().uncheck();
  await sleep(300);
  const pre = page.getByRole('button', { name: 'Pre-cuenta' }).first();
  await centrar(pre);
  await foto(page, '14-cuenta-acciones', [
    { el: pre, t: 'Pre-cuenta', d: 'Imprime el detalle con la propina sugerida para que el cliente revise. La mesa queda «Pre-cuenta impresa».', lado: 'dentro' },
    { el: page.getByRole('button', { name: 'Descuento' }).first(), t: 'Descuento', d: 'A toda la cuenta o a un producto, con motivo.', lado: 'dentro' },
    { el: page.getByRole('button', { name: /^Cobrar / }).first(), t: 'Cobrar', d: 'Abre la ventana de cobro de esa cuenta.', lado: 'dentro' },
  ]);
  await page.getByRole('button', { name: 'Descuento' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  const selects = dlg.locator('select');
  await selects.nth(2).selectOption({ index: 1 });
  await dlg.locator('input').first().fill('10');
  await sleep(300);
  await foto(page, '15-descuento', [
    { el: selects.nth(0), t: 'A qué', d: 'Toda la cuenta o un producto.' },
    { el: selects.nth(1), t: 'Tipo', d: 'Porcentaje o monto fijo en quetzales.' },
    { el: dlg.locator('input').first(), t: 'Cuánto', d: 'El porcentaje o el monto.' },
    { el: selects.nth(2), t: 'Motivo', d: 'Obligatorio: queda en el reporte de descuentos.' },
    { el: dlg.getByRole('button', { name: 'Aplicar descuento' }), t: 'Aplicar', d: 'Si pasa tu tope, pide autorización 🔑.', lado: 'dentro' },
  ]);
  await dlg.getByRole('button', { name: 'Aplicar descuento' }).click();
  await sleep(800);
  if (await page.getByRole('dialog', { name: 'Autorización necesaria' }).isVisible()) {
    await autorizar(page, null);
  } else await quieto(page);
});

escena('para-llevar', async () => {
  const { page } = await equipo('ana', CELULAR);
  await ir(page, '/mesero');
  await boton(page, 'Para llevar').click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await dlg.locator('input').first().fill('Sofía');
  await sleep(300);
  await foto(page, '16-para-llevar', [
    { el: dlg.locator('input').first(), t: 'Nombre', d: 'Opcional: el nombre del cliente para llamarlo cuando esté listo.' },
    { el: dlg.locator('input').nth(1), t: 'Teléfono', d: 'Opcional.' },
    { el: dlg.getByRole('button', { name: 'Crear orden' }), t: 'Crear orden', d: 'Abre la orden y pasa a tomar el pedido.', lado: 'dentro' },
  ]);
  await dlg.getByRole('button', { name: 'Cancelar' }).click();
  await sleep(300);
});

escena('cobro', async () => {
  const { page } = await equipo('carlos', ESCRITORIO);
  await ir(page, '/caja');
  await page.getByRole('link', { name: /^Cobrar Mesa (?!1$)/ }).first().click();
  await quieto(page);
  await page.getByRole('button', { name: /^Cobrar / }).first().click();
  const dlg = page.getByRole('dialog', { name: /^Cobrar/ });
  await dlg.waitFor();
  await sleep(500);
  const recibido = dlg.getByPlaceholder('0.00');
  await recibido.fill('150');
  await sleep(400);
  await foto(page, '17-cobro', [
    { el: dlg.getByRole('radio', { name: '10 %' }), t: 'Propina', d: 'Viene la sugerida. Puedes elegir 0 %, 15 % u «Otro». Es voluntaria.' },
    { el: dlg.getByRole('radio', { name: 'Efectivo' }), t: 'Forma de pago', d: 'Efectivo, Tarjeta o Transferencia.' },
    { el: recibido, t: 'Recibido', d: 'Lo que te dio el cliente. El vuelto aparece abajo, en grande.' },
    { el: dlg.getByRole('button', { name: 'Exacto' }), t: 'Exacto', d: 'Pone el total justo, sin vuelto.' },
    { el: dlg.getByRole('button', { name: /^Dividir en otro pago/ }), t: 'Pago mixto', d: 'Parte en efectivo y parte con tarjeta, por ejemplo.' },
    { el: dlg.getByRole('switch').first(), t: 'Factura electrónica', d: 'Actívala para certificar una factura FEL (capítulo 8).', lado: 'izq' },
    { el: dlg.getByRole('button', { name: /^Cobrar Q/ }), t: 'Cobrar', d: 'Registra el pago e imprime el recibo.', lado: 'dentro' },
  ]);
  // Factura a un NIT: el simulador devuelve el nombre de la SAT
  const sw = dlg.getByRole('switch').first();
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  await sleep(400);
  const nit = dlg.getByLabel(/NIT/).first();
  await nit.fill('1234567-9');
  await dlg.getByRole('button', { name: /^Buscar/ }).click();
  await sleep(1500);
  await centrar(nit);
  await foto(page, '17-factura', [
    { el: sw, t: 'Factura electrónica', d: 'Activada: al cobrar se certifica la factura con la SAT.', lado: 'izq' },
    { el: nit, t: 'NIT', d: 'El NIT del cliente, o «CF» (consumidor final).', lado: 'izq' },
    { el: dlg.getByRole('button', { name: /^Buscar/ }), t: 'Buscar en la SAT', d: 'Trae el nombre registrado de ese NIT. Si el NIT no existe, te avisa.', lado: 'abajo' },
  ], { recorte: dlg, margen: 8 });
  await dlg.getByRole('button', { name: /^Cobrar Q/ }).click();
  await quieto(page, 3000);
  await foto(page, '18-cobrado', []);
});

escena('caja', async () => {
  const { page } = await equipo('carlos', ESCRITORIO);
  await ir(page, '/caja');
  await foto(page, '19-caja', [
    { el: page.getByRole('heading', { name: /^Por cobrar/ }), t: 'Por cobrar', d: 'Todas las mesas y para llevar abiertas, con mesero, tiempo y lo que falta cobrar. Las que pidieron cuenta van primero.', lado: 'der' },
    { el: page.getByRole('link', { name: /^Cobrar / }).first(), t: 'Cobrar', d: 'Abre las cuentas de esa mesa para cobrar.', lado: 'izq' },
    { el: boton(page, 'Cobrar pre-cuenta QR'), t: 'Cobrar pre-cuenta QR', d: 'Sin internet: escanea el QR de la pre-cuenta del mesero.', lado: 'abajo' },
    { el: boton(page, 'Capturar comanda de papel'), t: 'Comanda de papel', d: 'Pasa al sistema lo que se anotó en papel cuando no había equipo.', lado: 'abajo' },
    { el: page.getByRole('heading', { name: /^Turno/ }), t: 'Turno', d: 'Fondo, cobros en efectivo, depósitos, retiros y el efectivo que debería haber.', lado: 'der' },
    { el: boton(page, 'Retiro'), t: 'Retiro / Depósito', d: 'Sacar o meter efectivo del cajón, con motivo. Se imprime un comprobante.', lado: 'dentro' },
    { el: boton(page, 'Hacer corte'), t: 'Hacer corte', d: 'Contar el efectivo y cerrar el turno.', lado: 'dentro' },
    { el: page.getByRole('button', { name: /^Pagadas hoy/ }), t: 'Pagadas hoy', d: 'Ábrela para buscar una cuenta pagada y reabrirla si hay que corregirla.', lado: 'dentro' },
  ]);
  await boton(page, 'Retiro').click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await dlg.locator('input').first().fill('200');
  await dlg.locator('select').first().selectOption({ index: 1 });
  await dlg.locator('input').nth(1).fill('Pago de hielo');
  await sleep(300);
  await foto(page, '20-retiro', [
    { el: dlg.locator('input').first(), t: 'Monto', d: 'Cuánto sale del cajón.', lado: 'izq' },
    { el: dlg.locator('select').first(), t: 'Motivo', d: 'Pago a proveedor, depósito al banco…', lado: 'izq' },
    { el: dlg.locator('input').nth(1), t: 'Nota', d: 'Opcional: el detalle.', lado: 'izq' },
    { el: dlg.getByRole('button', { name: 'Registrar retiro' }), t: 'Registrar', d: 'Lo resta del efectivo esperado e imprime el comprobante.', lado: 'izq' },
  ], { recorte: dlg, margen: 40 });
  await dlg.getByRole('button', { name: 'Registrar retiro' }).click();
  await sleep(800);
  if (await page.getByRole('dialog', { name: 'Autorización necesaria' }).isVisible()) await autorizar(page, null);
  await quieto(page);
  await page.getByRole('button', { name: /^Pagadas hoy/ }).click();
  await sleep(700);
  const reabrir = boton(page, 'Reabrir');
  await centrar(page.getByPlaceholder(/Ej\. /));
  await foto(page, '21-pagadas', [
    { el: page.getByPlaceholder(/Ej\. /), t: 'Buscar', d: 'Por folio o por mesa.', lado: 'dentro-der' },
    { el: reabrir, opcional: true, t: 'Reabrir', d: 'Vuelve a abrir una cuenta pagada en efectivo hoy para corregirla. Pide motivo y 🔑 según tu rol. Las pagadas con tarjeta no se reabren.', lado: 'izq' },
  ]);
  await page.getByRole('button', { name: /^Pagadas hoy/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await boton(page, 'Cobrar pre-cuenta QR').click();
  await sleep(1200);
  await foto(page, '22-qr', []);
  await page.keyboard.press('Escape');
  await sleep(500);
  await boton(page, 'Capturar comanda de papel').click();
  await sleep(1000);
  await foto(page, '22-papel', []);
  await page.keyboard.press('Escape');
  await sleep(500);
});

escena('corte', async () => {
  const { page } = await equipo('carlos', ESCRITORIO);
  await ir(page, '/caja');
  await boton(page, 'Hacer corte').click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  const campos = dlg.locator('input');
  await campos.nth(0).fill('2');
  await campos.nth(1).fill('3');
  await campos.nth(2).fill('4');
  await campos.nth(4).fill('6');
  await sleep(500);
  await foto(page, '23-corte', [
    { el: dlg.getByRole('radio', { name: 'Por billete y moneda' }), t: 'Cómo contar', d: 'Por billete y moneda (recomendado) o solo el total.', lado: 'abajo' },
    { el: campos.nth(0), t: 'Cantidades', d: 'Cuántos billetes o monedas hay de cada uno. El total se suma solo.', lado: 'izq' },
  ]);
  const comentario = dlg.locator('textarea, input').last();
  if (await dlg.getByText(/comentario/i).count()) await comentario.fill('Faltante revisado con el gerente').catch(() => {});
  await dlg.getByRole('button', { name: /^Cerrar turno/ }).click();
  await sleep(1000);
  if (await page.getByRole('dialog', { name: 'Autorización necesaria' }).isVisible()) await autorizar(page, null);
  await quieto(page, 1500);
  const fondo = page.getByLabel(/Fondo inicial/);
  await fondo.waitFor({ timeout: 10000 });
  await fondo.fill('500');
  await foto(page, '24-abrir-turno', [
    { el: fondo, t: 'Fondo inicial', d: 'El efectivo con el que empieza el cajón.', lado: 'izq' },
    { el: page.getByRole('button', { name: /^Abrir turno/ }), t: 'Abrir turno', d: 'Solo con internet. Desde ese momento la caja puede cobrar.', lado: 'izq' },
  ]);
  await page.getByRole('button', { name: /^Abrir turno/ }).click();
  await quieto(page);
});

escena('reportes', async () => {
  const { page } = await equipo('maria', ESCRITORIO);
  await ir(page, '/reportes');
  await foto(page, '25-hoy', [
    { el: page.getByRole('link', { name: 'Hoy', exact: true }), t: 'Hoy', d: 'Cómo va el día, en vivo.', lado: 'abajo' },
    { el: page.getByRole('link', { name: 'Reportes', exact: true }).last(), t: 'Reportes', d: 'El catálogo de reportes con filtros y descarga.', lado: 'abajo' },
    { el: page.getByRole('link', { name: 'Asistente', exact: true }), t: 'Asistente', d: 'Pregunta en palabras y te responde con tus datos.', lado: 'abajo' },
    { el: page.getByRole('heading', { name: 'Ventas de hoy' }), t: 'Ventas de hoy', d: 'Comparado con el mismo día de la semana pasada (sube o baja, con flecha y texto).' },
    { el: page.getByRole('heading', { name: 'En este momento' }), t: 'En este momento', d: 'Mesas abiertas, para llevar, en cocina y tiempos promedio.' },
    { el: page.getByRole('heading', { name: 'Control del día' }), t: 'Control del día', d: 'Cancelaciones, descuentos, reaperturas y propinas: lo que conviene revisar.' },
  ]);
  await ir(page, '/reportes/catalogo');
  await foto(page, '26-catalogo', [
    { el: page.getByPlaceholder(/propinas/), t: 'Buscar', d: 'Escribe lo que buscas: «propinas», «mesero», «cancelaciones»…', lado: 'der' },
    { el: page.getByRole('heading', { name: 'Ventas', exact: true }), t: 'Grupos', d: 'Ventas, cocina, caja, control, costeo…', lado: 'izq' },
    { el: page.getByRole('link', { name: /^Ventas por producto/ }), t: 'Un reporte', d: 'Tócalo para abrirlo. «Financiero» y «Auditoría» marcan los que ve solo el gerente o el dueño.', lado: 'dentro-der' },
  ]);
  await page.getByRole('link', { name: /^Ventas por producto/ }).click();
  await quieto(page, 1500);
  const periodo = page.locator('main select').first();
  const opcion = await periodo.evaluate((s) => [...s.options].find((o) => /7 días|semana|mes/i.test(o.text))?.value);
  if (opcion) await periodo.selectOption(opcion);
  await quieto(page, 1500);
  await foto(page, '27-reporte', [
    { el: page.getByRole('heading', { level: 2 }).first(), t: 'Reporte', d: 'Nombre y qué muestra.', lado: 'izq' },
    { el: page.locator('main select, main input').first(), t: 'Filtros', d: 'El periodo y los filtros (mesero, categoría…). La tabla se actualiza sola.', lado: 'izq' },
    { el: boton(page, 'Descargar Excel'), t: 'Descargar', d: 'En Excel o CSV, con lo mismo que ves.', lado: 'abajo' },
  ]);
  await ir(page, '/reportes/asistente');
  await foto(page, '28-asistente', [
    { el: page.getByRole('button', { name: /^¿Cuánto vendí/ }), t: 'Ejemplos', d: 'Toca una pregunta de ejemplo para hacerla.' },
    { el: page.locator('textarea'), t: 'Tu pregunta', d: 'Escríbela como se la harías a una persona.' },
    { el: boton(page, 'Preguntar'), t: 'Preguntar', d: 'Responde con tus datos: un texto corto, cifras y, si sirve, una tabla o gráfica.', lado: 'abajo' },
    { el: page.getByRole('heading', { name: 'Consultas recientes' }), t: 'Consultas recientes', d: 'Lo que ya preguntaste. Repetir una no gasta preguntas.', lado: 'izq' },
  ]);
});

/** Página de administración con sus marcas. */
async function admin(ruta, nombre, marcas = (page) => [], antes) {
  const { page } = await equipo('dev', ESCRITORIO);
  await ir(page, `/admin/${ruta}`);
  if (antes) await antes(page);
  await foto(page, nombre, marcas(page));
  return page;
}

escena('admin', async () => {
  await admin('restaurante', '29-restaurante', (p) => [
    { el: p.getByRole('navigation').getByRole('button', { name: 'Expandir menú' }).or(p.getByRole('button', { name: 'Expandir menú' })), t: 'Menú de secciones', d: 'Ábrelo para ver el nombre de cada sección.', lado: 'der' },
    { el: p.locator('main h1').first(), t: 'Tu plan', d: 'Plan, estado de la licencia y cuántos equipos y sucursales usas de los que incluye.', lado: 'izq' },
    { el: p.getByRole('heading', { name: 'Asistente de IA' }), t: 'Asistente de IA', d: 'Preguntas compradas, usadas y restantes.', lado: 'izq' },
    { el: p.getByRole('heading', { name: 'Datos del restaurante' }), t: 'Datos', d: 'Nombre comercial, razón social y NIT: salen en la app y en los tickets.', lado: 'izq' },
    { el: boton(p, 'Guardar cambios'), t: 'Guardar cambios', d: 'Los cambios llegan a todos los equipos en segundos.', lado: 'arriba' },
  ]);
  const page = await admin('restaurante', '29-apariencia', (p) => [
    { el: p.getByRole('radio', { name: 'Botanical Graphite' }), t: 'Tema de color', d: 'Elige uno de los temas.' },
    { el: p.getByRole('switch').last(), t: 'Color propio', d: 'Usa el color de tu marca. Mise revisa que se lea bien.', lado: 'izq' },
  ], async (p) => {
    await centrar(p.getByRole('heading', { name: 'Apariencia' }));
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await admin('menu', '30-menu', (p) => [
    { el: p.getByRole('tab', { name: 'Productos' }), t: 'Productos / Modificadores', d: 'Cambia entre productos y grupos de opciones.', lado: 'abajo' },
    { el: p.getByRole('button', { name: 'Entradas', exact: true }), t: 'Categorías', d: 'Elige una para ver sus productos. Se pueden reordenar.', lado: 'der' },
    { el: boton(p, 'Agregar categoría'), t: 'Agregar categoría', d: 'Escribe el nombre arriba y agrégala.', lado: 'der' },
  ]);
  const prod = await admin('menu', '31-producto', () => [], async (p) => {
    await p.locator('main').getByRole('button', { name: /Guacamol con totopos/ }).first().click();
    await sleep(900);
  });
  void prod;
  await admin('menu', '31-modificadores', () => [], async (p) => {
    await p.getByRole('tab', { name: 'Modificadores' }).click();
    await sleep(800);
  });
  await admin('mesas', '32-mesas', (p) => [
    { el: p.getByRole('heading', { name: 'Zonas' }), t: 'Zonas', d: 'Salón, Terraza… Agrega, renombra o desactiva.', lado: 'der' },
    { el: boton(p, 'Nueva mesa'), t: 'Nueva mesa', d: 'Número, capacidad y forma.', lado: 'abajo' },
    { el: p.getByRole('button', { name: 'Bloquear la mesa 1' }), t: 'Bloquear', d: 'La mesa no se puede usar (por ejemplo, reservada o dañada).', lado: 'izq' },
    { el: p.getByRole('button', { name: 'Editar la mesa 1' }), t: 'Editar', d: 'Cambia sus datos o dala de baja.', lado: 'izq' },
  ]);
  await admin('insumos', '33-insumos', (p) => [
    { el: boton(p, 'Nuevo insumo'), t: 'Nuevo insumo', d: 'Ingrediente con su unidad y costo.', lado: 'izq' },
  ]);
  await admin('costeo', '33-costeo', (p) => [
    { el: p.getByRole('button', { name: /^Receta de/ }).first(), t: 'Receta', d: 'Qué insumos lleva el plato y cuánto de cada uno.', lado: 'izq' },
    { el: p.getByRole('button', { name: /^Objetivo de/ }).first(), t: 'Objetivo', d: 'El porcentaje de costo que quieres para la categoría; Mise sugiere el precio.', lado: 'izq' },
  ]);
  await admin('cajas', '34-cajas', (p) => [
    { el: boton(p, 'Nueva caja'), t: 'Nueva caja', d: 'Cada caja con su nombre, si es la principal, fondo fijo o variable y si se cuenta por denominación.', lado: 'izq' },
  ]);
  await admin('tickets', '35-tickets', (p) => [
    { el: p.getByRole('button', { name: 'Comanda', exact: true }), t: 'Documento', d: 'Comanda, pre-cuenta, recibo, corte, retiro y depósito.', lado: 'der' },
    { el: p.locator('main textarea').first(), t: 'Encabezado y pie', d: 'El texto de arriba y de abajo del ticket.', lado: 'izq' },
    { el: p.locator('main select').first(), t: 'Papel', d: '80 mm o 58 mm, según tu impresora.', lado: 'izq' },
    { el: boton(p, 'Imprimir prueba'), t: 'Imprimir prueba', d: 'Para ver cómo queda.', lado: 'izq' },
  ]);
  await admin('metodos-pago', '36-metodos', (p) => [
    { el: boton(p, 'Nuevo método'), t: 'Nuevo método', d: 'Por ejemplo «Tarjeta Visanet» o «Cheque»: si pide referencia y si es efectivo.', lado: 'izq' },
  ]);
  await admin('motivos', '36-motivos', (p) => [
    { el: p.getByRole('button', { name: 'Cancelar ítem', exact: true }), t: 'Tipo de motivo', d: 'Cancelación, descuento, reapertura, retiro, depósito y conflicto.', lado: 'der' },
    { el: p.locator('main input').last(), t: 'Nuevo motivo', d: 'Escríbelo y agrégalo.', lado: 'arriba' },
  ]);
  await admin('facturas', '37-facturas', (p) => [
    { el: boton(p, 'Probar conexión'), t: 'Probar conexión', d: 'Revisa que Mise pueda hablar con el certificador.', lado: 'izq' },
    { el: p.locator('main select').first(), t: 'Filtros', d: 'Por fechas y por estado: certificada, pendiente, con error o anulada.', lado: 'abajo' },
  ]);
  await admin('dispositivos', '38-dispositivos', (p) => [
    { el: p.getByRole('heading', { name: 'Equipos registrados' }), t: 'Equipos', d: 'Cada celular, tablet o PC que ha entrado, con su tipo y última conexión.', lado: 'izq' },
    { el: p.getByRole('button', { name: /^Editar Equipo/ }).first(), t: 'Editar', d: 'Ponle nombre («Caja 1», «Celular de Ana») o revócalo si se perdió.', lado: 'izq' },
  ]);
  await admin('usuarios', '39-usuarios', (p) => [
    { el: boton(p, 'Nuevo usuario'), t: 'Nuevo usuario', d: 'Nombre, usuario, roles, contraseña y PIN.', lado: 'izq' },
    { el: p.getByRole('button', { name: /^Editar a Ana/ }), t: 'Editar', d: 'Cambiar roles, PIN, desbloquear o desactivar.', lado: 'izq' },
  ]);
  await admin('roles', '40-roles', (p) => [
    { el: p.getByRole('button', { name: /^Mesero/ }), t: 'Rol', d: 'Cada rol con cuántas personas lo tienen.', lado: 'der' },
    { el: p.getByRole('heading', { name: 'Configuración' }), t: 'Permisos', d: 'Marca lo que puede hacer el rol, agrupado por tema.', lado: 'izq' },
    { el: boton(p, 'Nuevo rol'), t: 'Nuevo rol', d: 'Por ejemplo «Jefe de meseros».', lado: 'der' },
  ]);
  await admin('conflictos', '41-conflictos', (p) => [
    { el: p.getByRole('tab', { name: 'Por revisar' }), t: 'Por revisar', d: 'Lo que no se pudo unir solo después de trabajar sin internet.', lado: 'abajo' },
    { el: p.getByRole('tab', { name: 'Resueltos' }), t: 'Resueltos', d: 'Lo ya revisado, con la nota de quién lo resolvió.', lado: 'abajo' },
  ]);
});

// Cambia el plan en la base de las capturas (docker exec, como en Docs/20)
async function plan(nombre) {
  const { execFileSync } = await import('node:child_process');
  const modulos =
    nombre === 'BASICO'
      ? '{"ai": false, "fel": false, "recipes": false, "multiBranch": false, "advancedReports": false}'
      : '{"ai": true, "fel": true, "recipes": true, "multiBranch": true, "advancedReports": true}';
  execFileSync('docker', [
    'exec', 'mise-postgres', 'psql', '-U', process.env.MANUAL_DB_USER ?? 'mise_dev_app', '-d', process.env.MANUAL_DB ?? 'mise_manual',
    '-tAc', `update license set plan='${nombre}', modules='${modulos}'`,
  ]);
}

escena('plan-basico', async () => {
  await plan('BASICO');
  try {
    const { page } = await equipo('maria', ESCRITORIO);
    // El backend guarda la licencia en caché hasta 30 s
    await sleep(32000);
    await ir(page, '/reportes');
    await page.getByText(/parte de Mise Pro/).first().waitFor({ timeout: 20000 });
    await foto(page, '42-plan-basico', []);
    const adm = (await equipo('dev', ESCRITORIO)).page;
    await ir(adm, '/admin/restaurante');
    await adm.getByRole('heading', { name: 'Restaurante', level: 1 }).waitFor({ timeout: 20000 });
    await adm.getByRole('button', { name: 'Expandir menú' }).click();
    await quieto(adm, 800);
    await foto(adm, '42-plan-menu', [
      { el: adm.getByRole('link', { name: /^Costeo/ }), t: 'Candado', d: 'Las secciones que no trae tu plan se ven con candado.', lado: 'der' },
    ]);
    await adm.getByRole('button', { name: /Contraer menú|Expandir menú/ }).click().catch(() => {});
  } finally {
    await plan('PRO_FEL');
  }
});

escena('sin-internet', async () => {
  const { ctx, page } = await equipo('luis', CELULAR);
  await ir(page, '/mesero');
  await ctx.setOffline(true);
  await sleep(2500);
  await foto(page, '43-sin-conexion', [
    { el: page.getByText('Sin conexión').first(), t: 'Sin conexión', d: 'En rojo, con ícono y texto.', lado: 'izq', dx: -8 },
    { el: page.getByText(/^Sin internet: puedes tomar pedidos/), t: 'Qué se puede', d: 'Tomar pedidos y cobrar sí; abrir turno, reportes y configuración esperan.', lado: 'dentro', dx: -6 },
  ]);
  await page.getByRole('button', { name: /^Mesa 2,/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Abrir mesa' }).click();
  await sleep(1200);
  await boton(page, 'Tomar pedido').click();
  await sleep(800);
  await page.getByPlaceholder('Buscar producto').fill('guacamol con');
  await sleep(500);
  await page.getByRole('button', { name: /^Guacamol con totopos/ }).click();
  await sleep(400);
  await boton(page, 'Enviar a cocina').click();
  await sleep(1500);
  await foto(page, '43-pendientes', [
    { el: page.getByText(/acci(ón|ones) sin enviar/).first(), t: 'Acciones sin enviar', d: 'Lo que hiciste sin internet. Se envía solo, en orden, cuando vuelve la conexión.', lado: 'abajo' },
  ]);
  await page.getByRole('button', { name: 'Listo' }).click().catch(() => {});
  await sleep(500);
  await foto(page, '43-pendientes-mesa', [
    { el: page.getByText('Sin enviar').first(), t: 'Sin enviar', d: 'La ronda está guardada en el equipo, con folio temporal.', lado: 'abajo' },
  ]);
  await ctx.setOffline(false);
  await sleep(8000);
  await foto(page, '43-de-vuelta', []);
});



// ── Servidor de desarrollo para las capturas ─────────────────────────────────────────────
async function servidor() {
  const frontend = join(RAIZ, 'frontend');
  const req = createRequire(join(frontend, 'package.json'));
  const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
  const port = Number(new URL(BASE).port || 5295);
  const server = await createServer({
    root: frontend,
    configFile: join(frontend, 'vite.config.ts'),
    server: {
      port,
      strictPort: true,
      proxy: {
        '/api': values.api,
        '/socket.io': { target: values.api, ws: true },
      },
    },
  });
  await server.listen();
  server.printUrls();
}

async function capturas() {
  mkdirSync(CAPTURAS, { recursive: true });
  const { chromium } = require('playwright-core');
  browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const solo = values.solo ? new Set(values.solo.split(',')) : null;
  try {
    for (const e of ESCENAS) {
      if (solo && !solo.has(e.nombre)) continue;
      console.log(`▶ ${e.nombre}`);
      try {
        await e.fn();
      } catch (error) {
        // Para depurar: guarda cómo quedó cada pantalla abierta y la lista de controles
        for (const [clave, { page }] of equipos) {
          await page.screenshot({ path: join(CAPTURAS, `_error-${clave.replace(':', '-')}.png`) }).catch(() => {});
        }
        throw error;
      }
    }
  } finally {
    await browser.close();
  }
}

const comando = positionals[0];
if (comando === 'servidor') await servidor();
else if (comando === 'capturas') await capturas();
else if (comando === 'pdf') await (await import('./pdf.mjs')).generarPdf({ AQUI, require });
else {
  console.log('Uso: node Docs/manual/generar-manual.mjs servidor | capturas [--solo a,b] | pdf');
  process.exit(1);
}

