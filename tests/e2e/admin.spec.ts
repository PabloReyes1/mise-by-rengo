// Administración (Docs/14 §10.5): crear un producto y verlo en el mesero (QA-083), y el bloqueo
// por plan de la licencia (RF-257, Docs/21 §11): con Mise Básico, Reportes muestra la invitación a
// Mise Pro en vez del dashboard.
import { expect, test } from '@playwright/test';
import { loginPassword, openAs, openTable, txt } from './support/app.ts';
import { setPlan } from './support/db.ts';

test('el administrador crea un producto y el mesero lo ve al tomar pedido (QA-083)', async ({
  page,
  browser,
}) => {
  const name = `Tres leches E2E ${Date.now().toString(36)}`;
  await loginPassword(page, 'dev', 'desarrollo-local');
  await page.waitForURL(/\/admin/);
  await page.goto('/admin/menu');
  await page.getByRole('complementary').getByRole('button', { name: 'Postres' }).click();
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill(name);
  await page.getByRole('textbox', { name: 'Precio (impuestos incluidos)' }).fill('27.50');
  await page
    .getByRole('textbox', { name: 'Código interno (SKU)' })
    .fill(`E2E-${Date.now().toString(36)}`);
  await page.getByRole('combobox', { name: 'Categoría' }).selectOption({ label: 'Postres' });
  await page.getByRole('button', { name: 'Crear producto' }).click();
  await expect(page.getByRole('heading', { name: 'Postres', level: 2 })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText(txt('Q 27.50'));

  // El mesero (otro equipo) lo encuentra en la toma de pedido
  const mesero = await openAs(browser, 'luis', 'celular');
  try {
    await mesero.page.getByRole('radio', { name: /^Todas/ }).click();
    await openTable(mesero.page, '10', 2);
    await mesero.page.getByRole('button', { name: 'Tomar pedido' }).click();
    await mesero.page.getByRole('searchbox', { name: 'Buscar producto' }).fill('tres leches');
    await expect(mesero.page.getByRole('button', { name: txt(`${name}, Q 27.50`) })).toBeVisible();
  } finally {
    await mesero.context.close();
  }
});

test.describe('plan de la licencia', () => {
  test.afterEach(async () => {
    await setPlan('PRO_FEL');
  });

  test('con Mise Básico, Reportes muestra la invitación a Mise Pro (RF-257)', async ({ page }) => {
    // Cada cambio de plan espera la caché de 30 s de la licencia en el backend
    test.setTimeout(180_000);
    await setPlan('BASICO');
    await loginPassword(page, 'maria');
    await page.waitForURL(/\/(admin|reportes)/);
    await page.goto('/reportes');
    await expect(
      page.getByRole('heading', { name: 'El dashboard y los reportes son parte de Mise Pro' }),
    ).toBeVisible();
    await expect(page.getByText('Para activarlo, escríbele a DENGO.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ventas de hoy' })).toHaveCount(0);

    // Con Mise Pro vuelve el dashboard sin reinstalar nada
    await setPlan('PRO');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ventas de hoy' })).toBeVisible();
  });
});
