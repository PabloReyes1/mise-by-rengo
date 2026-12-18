// Sin internet (Docs/09; Docs/14 §4 PR-200 y §10.6 QA-100 a QA-102): el mesero toma pedidos sin
// conexión; al volver, la outbox los sube solos, en orden y una sola vez (sin duplicados).
// Corre en Chromium de escritorio y en el celular emulado (@movil), cada uno con sus mesas.
import { expect, test, type Page } from '@playwright/test';
import { loginPin, openTable, tapProduct } from './support/app.ts';
import { tableActivity } from './support/db.ts';

const status = (page: Page) => page.getByRole('banner').getByRole('status');
const pendingNotice = (page: Page) =>
  page.getByRole('status').filter({ hasText: /acci(ón|ones) sin enviar/ });

/** Toma un pedido de dos postres y lo envía; sin conexión cierra la ventana del QR para cocina. */
async function sendDesserts(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Tomar pedido' }).click();
  await tapProduct(page, 'flan', 'Flan de caramelo');
  await tapProduct(page, 'rellenitos', 'Rellenitos de plátano');
  await page.getByRole('button', { name: 'Enviar a cocina' }).click();
  // Sin conexión la cocina no la recibe sola: se ofrece el QR para mostrárselo
  await page
    .getByRole('dialog', { name: 'Ronda 1 para cocina' })
    .getByRole('button', { name: 'Listo' })
    .click();
  await expect(page.getByRole('heading', { name: /^Ronda 1 · M\d+-\d+/ })).toBeVisible(); // folio temporal
  await expect(pendingNotice(page)).toBeVisible();
}

test('mesa abierta en línea y pedido sin internet: al volver se envía solo @movil', async ({
  page,
  context,
}, info) => {
  const table = info.project.name === 'movil' ? '9' : '7';
  await loginPin(page, 'ana');
  // La red se cae antes de que la mesa lea sus cuentas: igual se puede enviar (SC-104)
  const bills = '**/api/occupancies/*/bills';
  await page.route(bills, (route) => route.abort());
  await openTable(page, table, 2);
  await expect(page.getByRole('listitem').filter({ hasText: 'Cuenta 1' })).toBeVisible();

  await context.setOffline(true);
  await expect(status(page)).toContainText('Sin conexión'); // QA-100
  await sendDesserts(page); // QA-101, PR-200
  expect((await tableActivity(table)).orders).toBe(0); // el servidor todavía no lo tiene

  await page.unroute(bills);
  await context.setOffline(false); // QA-102
  await expect(status(page)).toHaveText('En línea', { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: /^Ronda 1 · \d{6}/ })).toBeVisible(); // folio definitivo
  await expect(pendingNotice(page)).toHaveCount(0);
  await expect.poll(() => tableActivity(table)).toEqual({ occupancies: 1, orders: 1, items: 2 });
});

test('mesa abierta y pedido sin internet: al volver se suben una sola vez @movil', async ({
  page,
  context,
}, info) => {
  const table = info.project.name === 'movil' ? '12' : '11';
  await loginPin(page, 'ana');
  await expect(page.getByRole('heading', { name: 'Mesas' })).toBeVisible();

  await context.setOffline(true);
  await expect(status(page)).toContainText('Sin conexión');
  await openTable(page, table, 2); // la mesa también se abre sin conexión
  await sendDesserts(page);
  expect((await tableActivity(table)).occupancies).toBe(0);

  await context.setOffline(false);
  await expect(status(page)).toHaveText('En línea', { timeout: 30_000 });
  await expect(pendingNotice(page)).toHaveCount(0, { timeout: 30_000 });
  // Una sola ocupación, un solo pedido y sus dos ítems
  await expect.poll(() => tableActivity(table)).toEqual({ occupancies: 1, orders: 1, items: 2 });
  // La pantalla se pone al día sola, sin recargar: folio definitivo (SC-103)
  await expect(page.getByRole('heading', { name: /^Ronda 1 · \d{6}/ })).toBeVisible();
  await expect(page.getByText('Sin enviar', { exact: true })).toBeHidden();

  // Al recargar se ve lo mismo y no se vuelve a enviar nada
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Ronda 1 · \d{6}/ })).toBeVisible();
  expect(await tableActivity(table)).toEqual({ occupancies: 1, orders: 1, items: 2 });
});
