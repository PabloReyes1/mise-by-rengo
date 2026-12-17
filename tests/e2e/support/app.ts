// Ayudas de las pruebas E2E: equipos (contextos de navegador), entrar, impresión simulada.
import { devices, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { WEB_URL } from './env.ts';

/** Usuarios del seed de demo (Docs/14 §0). Contraseña de todos: demo-1234. */
export const USERS = {
  maria: { pin: '2222', home: /\/(admin|reportes)/ },
  carlos: { pin: '3333', home: /\/caja/ },
  ana: { pin: '1111', home: /\/mesero/ },
  luis: { pin: '4444', home: /\/mesero/ },
  cocina: { pin: '5555', home: /\/kds/ },
  dev: { pin: '0000', home: /\/admin/ },
} as const;
export type DemoUser = keyof typeof USERS;
export const DEMO_PASSWORD = 'demo-1234';

/**
 * Impresión simulada: Mise imprime con el diálogo del navegador desde un iframe oculto
 * (core/print/browser-print.ts). Se reemplaza print() del iframe para guardar el texto del ticket
 * en window.__misePrints, sin abrir diálogos. Las impresoras reales no se prueban aquí (Docs/14 §7).
 */
function printStub(): void {
  const w = window as unknown as { __misePrints: string[] };
  w.__misePrints = [];
  const append = Object.getOwnPropertyDescriptor(Node.prototype, 'appendChild')?.value as (
    this: Node,
    child: Node,
  ) => Node;
  Node.prototype.appendChild = function <T extends Node>(this: Node, child: T): T {
    const added = append.call(this, child) as T;
    if (child instanceof HTMLIFrameElement && child.contentWindow) {
      const frame = child.contentWindow;
      frame.print = () => {
        w.__misePrints.push(`${frame.document.title}\n${frame.document.body.innerText}`);
      };
    }
    return added;
  };
  window.print = () => {
    w.__misePrints.push(`${document.title}\n(página completa)`);
  };
}

export type DeviceKind = 'celular' | 'tablet' | 'pc';

/** Un "equipo" del restaurante = un contexto de navegador con su propio almacenamiento. */
export async function newDevice(
  browser: Browser,
  kind: DeviceKind = 'pc',
): Promise<BrowserContext> {
  const base =
    kind === 'celular'
      ? (({ defaultBrowserType: _b, ...rest }) => rest)(devices['Pixel 7'])
      : kind === 'tablet'
        ? { viewport: { width: 1024, height: 768 } }
        : { viewport: { width: 1280, height: 900 } };
  const context = await browser.newContext({
    ...base,
    baseURL: WEB_URL,
    locale: 'es-GT',
    timezoneId: 'America/Guatemala',
  });
  await context.addInitScript(printStub);
  return context;
}

/** Textos impresos en esta página (tickets), en orden. */
export async function printed(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __misePrints: string[] }).__misePrints);
}

/** Espera a que se imprima un ticket que cumpla `match` y lo devuelve. */
export async function waitForPrint(page: Page, match: RegExp): Promise<string> {
  let found = '';
  let all: string[] = [];
  try {
    await expect
      .poll(async () => {
        all = await printed(page);
        found = all.find((t) => match.test(t)) ?? '';
        return found;
      })
      .not.toBe('');
  } catch {
    throw new Error(
      `Ningún ticket impreso cumple ${String(match)}. Impresos:\n${all.join('\n---\n')}`,
    );
  }
  return found;
}

async function fillUser(page: Page, user: string): Promise<void> {
  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(user);
}

/** Entrar con usuario + PIN (teclado en pantalla). */
export async function loginPin(page: Page, user: DemoUser, pin: string = USERS[user].pin) {
  await fillUser(page, user);
  await page.getByRole('radio', { name: 'PIN' }).click();
  const keypad = page.getByRole('group', { name: 'PIN' });
  for (const digit of pin) await keypad.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: 'Entrar' }).click();
}

/** Entrar con usuario + contraseña. */
export async function loginPassword(page: Page, user: string, password = DEMO_PASSWORD) {
  await fillUser(page, user);
  await page.getByRole('radio', { name: 'Contraseña' }).click();
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

/** Abre un equipo, entra con PIN y espera la pantalla de inicio del rol. */
export async function openAs(
  browser: Browser,
  user: DemoUser,
  kind: DeviceKind = 'pc',
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await newDevice(browser, kind);
  const page = await context.newPage();
  await loginPin(page, user);
  await page.waitForURL(USERS[user].home);
  return { context, page };
}

/** Mesa del mapa del mesero por número ("5" → "Mesa 5, …"). */
export function tableButton(page: Page, name: string) {
  return page.getByRole('button', { name: new RegExp(`^Mesa ${name},`) });
}

/** Abre una mesa libre desde el mapa y espera la pantalla de la ocupación. */
export async function openTable(page: Page, name: string, guests?: number): Promise<void> {
  await tableButton(page, name).click();
  const dialog = page.getByRole('dialog', { name: `Abrir mesa ${name}` });
  if (guests !== undefined)
    await dialog.getByRole('textbox', { name: 'Comensales' }).fill(String(guests));
  await dialog.getByRole('button', { name: 'Abrir mesa' }).click();
  await page.waitForURL(/\/mesero\/ocupacion\/[^/]+$/);
}

/** Busca un producto en la toma de pedido y lo toca (sin opciones se agrega con un toque). */
export async function tapProduct(page: Page, search: string, name: string): Promise<void> {
  await page.getByRole('searchbox', { name: 'Buscar producto' }).fill(search);
  await page.getByRole('button', { name: new RegExp(`^${name},`) }).click();
}

/** ID de la ocupación de la URL actual (/mesero/ocupacion/:id). */
export function occupancyIdFromUrl(page: Page): string {
  const id = /\/ocupacion\/([^/]+)/.exec(page.url())?.[1];
  if (!id) throw new Error(`No hay ocupación en la URL ${page.url()}`);
  return id;
}

/**
 * Texto con montos como expresión regular: Intl separa "Q" y la cifra con un espacio duro
 * (U+00A0) y una etiqueta y su monto pueden ir en elementos sin espacio entre ellos ("VueltoQ 8.00"),
 * así que cada espacio acepta cero o más espacios. `exact` exige el texto completo.
 */
export function txt(text: string, exact = false): RegExp {
  const body = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*');
  return new RegExp(exact ? `^${body}$` : body);
}
