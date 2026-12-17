// Entrar con usuario + contraseña o usuario + PIN (Docs/14 §10.1: QA-001, QA-002). También en el
// celular emulado (@movil).
import { expect, test } from '@playwright/test';
import { loginPassword, loginPin } from './support/app.ts';

test.describe('Entrar @movil', () => {
  test('usuario + contraseña lleva al mapa de mesas (QA-002)', async ({ page }) => {
    await loginPassword(page, 'ana');
    await expect(page).toHaveURL(/\/mesero$/);
    await expect(page.getByRole('heading', { name: 'Mesas' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'En línea' })).toBeVisible();
  });

  test('usuario + PIN lleva al área del rol (QA-001)', async ({ page }) => {
    await loginPin(page, 'carlos');
    await expect(page).toHaveURL(/\/caja$/);
    await expect(page.getByRole('heading', { name: 'Caja', level: 2 })).toBeVisible();
    // En el celular el nombre va oculto junto a sus iniciales: se revisa el texto de la barra
    await expect(page.getByRole('banner')).toContainText('Carlos Cajero');
  });

  test('un PIN equivocado no entra', async ({ page }) => {
    await loginPin(page, 'luis', '9999');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/entrar$/);
  });
});
