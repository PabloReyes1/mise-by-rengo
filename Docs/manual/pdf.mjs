// Arma el PDF del manual (lo llama `node Docs/manual/generar-manual.mjs pdf`).
//   1. Lee manual.html y cambia cada <figure data-captura="nombre"> por la imagen de capturas/ y
//      su tabla de botones (capturas/leyendas.json).
//   2. Imprime cada capítulo por separado para saber en qué página empieza y llena el índice.
//   3. Imprime todo junto en A4 con el número de página abajo: Manual-de-uso-Mise.pdf.
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const escapar = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Ancho y alto de un PNG (cabecera IHDR). */
function medidas(archivo) {
  const b = readFileSync(archivo);
  return { ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
}

/** Cuántas páginas tiene un PDF de Chrome (cuenta los objetos /Type /Page). */
const paginas = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

function figuras(html, AQUI, leyendas) {
  return html.replace(
    /<figure data-captura="([^"]+)"([^>]*)>([\s\S]*?)<\/figure>/g,
    (_, nombre, atributos, pie) => {
      const archivo = join(AQUI, 'capturas', `${nombre}.png`);
      if (!existsSync(archivo)) {
        console.warn(`  ⚠ falta la captura ${nombre}.png`);
        return `<p class="aviso">Falta la imagen «${escapar(nombre)}».</p>`;
      }
      const { ancho, alto } = medidas(archivo);
      const marcas = leyendas[nombre]?.marcas ?? [];
      // Celular (vertical): imagen a la izquierda y botones a la derecha; lo demás, a lo ancho
      const vertical = alto > ancho * 1.2;
      const recorte = /data-tamano="([^"]+)"/.exec(atributos)?.[1] ?? '';
      const tabla = marcas.length
        ? `<table class="leyenda"><tbody>${marcas
            .map(
              (m) =>
                `<tr><td class="n"><span class="marca">${m.n}</span></td><td><b>${escapar(m.t)}.</b> ${escapar(m.d)}</td></tr>`,
            )
            .join('')}</tbody></table>`
        : '';
      return `<figure class="captura ${vertical ? 'vertical' : 'ancha'} ${recorte}">
  <div class="marco"><img src="capturas/${nombre}.png" alt="${escapar(pie.replace(/<[^>]+>/g, '').trim())}"></div>
  <div class="texto">${pie.trim() ? `<figcaption>${pie.trim()}</figcaption>` : ''}${tabla}</div>
</figure>`;
    },
  );
}

export async function generarPdf({ AQUI, require }) {
  const fuente = readFileSync(join(AQUI, 'manual.html'), 'utf8');
  const leyendas = JSON.parse(readFileSync(join(AQUI, 'capturas', 'leyendas.json'), 'utf8'));
  const inter = pathToFileURL(
    require.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', {
      paths: [join(AQUI, '../../frontend')],
    }),
  ).href;
  let html = figuras(fuente, AQUI, leyendas)
    .replace('<head>', `<head><base href="${pathToFileURL(AQUI).href}/">`)
    .replace('__FUENTE_INTER__', inter);

  // Índice: un renglón por capítulo (h1) y sus secciones (h2)
  const capitulos = [...html.matchAll(/<section class="capitulo" id="([^"]+)">\s*<h1>([\s\S]*?)<\/h1>/g)].map(
    (m) => ({ id: m[1], titulo: m[2] }),
  );
  const indice = capitulos
    .map((c) => {
      const cuerpo = html.slice(html.indexOf(`id="${c.id}"`));
      const fin = cuerpo.indexOf('</section>');
      const secciones = [...cuerpo.slice(0, fin).matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)]
        .map((s) => `<li class="sec"><a href="#${s[1]}">${s[2]}</a></li>`)
        .join('');
      return `<li class="cap"><a href="#${c.id}"><span>${c.titulo}</span><span class="pag" data-para="${c.id}">00</span></a></li>${secciones}`;
    })
    .join('');
  html = html.replace('<!--INDICE-->', `<ol class="indice">${indice}</ol>`);

  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  const dir = mkdtempSync(join(tmpdir(), 'manual-mise-'));
  try {
    const page = await browser.newPage();
    const opciones = {
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', bottom: '18mm', left: '16mm', right: '16mm' },
    };
    const cargar = async (contenido) => {
      const archivo = join(dir, 'manual.html');
      writeFileSync(archivo, contenido);
      await page.goto(pathToFileURL(archivo).href);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    };

    // 1. Páginas antes del primer capítulo (portada, cómo usar, índice) y de cada capítulo
    await cargar(html);
    const total = async (soloId) => {
      await page.evaluate((id) => {
        for (const s of document.querySelectorAll('body > section')) {
          const esCapitulo = s.classList.contains('capitulo');
          s.style.display = id === null ? (esCapitulo ? 'none' : '') : s.id === id ? '' : 'none';
        }
      }, soloId);
      return paginas(await page.pdf(opciones));
    };
    let pagina = (await total(null)) + 1;
    const inicio = {};
    for (const c of capitulos) {
      inicio[c.id] = pagina;
      pagina += await total(c.id);
    }
    // 2. Llena el índice y saca el PDF final
    html = html.replace(/<span class="pag" data-para="([^"]+)">00<\/span>/g, (_, id) => `<span class="pag">${inicio[id]}</span>`);
    await cargar(html);
    const pdf = await page.pdf({
      ...opciones,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;padding:0 16mm;font:9px 'Segoe UI',system-ui,sans-serif;color:#526D61;display:flex;justify-content:space-between">
        <span>Mise · Manual de uso · DENGO</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`,
    });
    const salida = join(AQUI, 'Manual-de-uso-Mise.pdf');
    writeFileSync(salida, pdf);
    console.log(`✓ ${salida} (${paginas(pdf)} páginas)`);
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
