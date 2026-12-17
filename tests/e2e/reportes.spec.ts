// Dashboard y reportes con los datos del seed de demo (Docs/12; Docs/14 §10.5 QA-080, QA-081).
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { loginPin } from './support/app.ts';

test.beforeEach(async ({ page }) => {
  await loginPin(page, 'maria');
  await page.waitForURL(/\/(admin|reportes)/);
});

test('el dashboard de hoy carga con ventas, ticket promedio y cubiertos (QA-080)', async ({
  page,
}) => {
  await page.goto('/reportes');
  const sales = page.getByRole('region', { name: 'Ventas del día' });
  await expect(sales.getByRole('heading', { name: 'Ventas de hoy' })).toBeVisible();
  await expect(sales).toContainText(/Q\s\d/);
  await expect(sales.getByRole('heading', { name: 'Ticket promedio' })).toBeVisible();
  await expect(sales.getByRole('heading', { name: 'Cubiertos' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'En este momento' })).toBeVisible();
});

test('ventas por periodo de los últimos 7 días y descarga en CSV (QA-081)', async ({ page }) => {
  await page.goto('/reportes/catalogo');
  await page.getByRole('link', { name: /^Ventas por periodo/ }).click();
  await expect(page.getByRole('heading', { name: 'Ventas por periodo' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Periodo' }).selectOption({ label: 'Últimos 7 días' });
  const table = page.getByRole('table', { name: 'Ventas por periodo' });
  // El seed simula varios días de operación: hay más de una fila de datos
  await expect.poll(async () => table.getByRole('row').count()).toBeGreaterThan(3);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Descargar CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Ventas netas');
});
