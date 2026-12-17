// Un servicio completo con varios equipos a la vez (Docs/14 §2 PR-001, PR-006, PR-012; §10.2–10.4):
// el mesero en un celular, la cocina en una PC y la caja en una tablet, cada uno con su sesión.
// Las pruebas van en orden y comparten el estado (turno de caja, mesas 5 y 6).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { openAs, openTable, tableButton, tapProduct, txt, waitForPrint } from './support/app.ts';

test.describe.configure({ mode: 'serial' });

let contexts: BrowserContext[] = [];
let mesero: Page;
let cocina: Page;
let caja: Page;

test.beforeAll(async ({ browser }) => {
  const a = await openAs(browser, 'ana', 'celular');
  const k = await openAs(browser, 'cocina', 'pc');
  const c = await openAs(browser, 'carlos', 'tablet');
  contexts = [a.context, k.context, c.context];
  mesero = a.page;
  cocina = k.page;
  caja = c.page;
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
});

test('el mesero envía una ronda con modificadores, cocina la prepara y el mesero ve "listo"', async () => {
  // Abrir la mesa 5 con 2 comensales (QA-012)
  await openTable(mesero, '5', 2);
  await expect(mesero.getByRole('heading', { name: 'Mesa 5' })).toBeVisible();

  // Tomar pedido: producto con modificador obligatorio y extra con costo (QA-014, PR-003)
  await mesero.getByRole('button', { name: 'Tomar pedido' }).click();
  await tapProduct(mesero, 'churrasco', 'Churrasco');
  const options = mesero.getByRole('dialog', { name: 'Churrasco' });
  await expect(
    options.getByRole('group', { name: /Término de la carne Obligatorio/ }),
  ).toBeVisible();
  await options.getByRole('radio', { name: 'Término medio' }).check();
  await options.getByRole('checkbox', { name: /Aguacate/ }).check();
  await options.getByRole('button', { name: txt('Agregar · Q 103.00') }).click();
  // Producto sin opciones: un toque (QA-013)
  await tapProduct(mesero, 'cafe', 'Café de olla');
  // En el celular la ronda va en la barra de abajo: cantidad y total
  await expect(
    mesero.getByRole('button', { name: txt('Ver la ronda: 2 productos, Q 115.00') }),
  ).toBeVisible();
  await mesero.getByRole('button', { name: 'Enviar a cocina' }).click();
  await expect(
    mesero.getByRole('status').filter({ hasText: 'Pedido enviado a cocina.' }),
  ).toBeVisible();
  await expect(mesero.getByRole('listitem').filter({ hasText: 'Cuenta 1' })).toContainText(
    txt('Q 115.00'),
  );

  // Cocina la recibe en tiempo real (QA-060), la acepta y la marca lista (QA-062, PR-006)
  const ticket = cocina.getByRole('article', { name: /^Mesa 5,/ });
  await expect(ticket).toBeVisible();
  await expect(ticket.getByText('Término medio')).toBeVisible();
  await expect(ticket.getByText('Aguacate')).toBeVisible();
  await ticket.getByRole('button', { name: 'Aceptar' }).click();
  await ticket.getByRole('button', { name: 'Pedido listo' }).click();
  await expect(cocina.getByRole('region', { name: /Listos para entregar/ })).toContainText(
    'Mesa 5',
  );

  // El mesero ve la mesa "Lista para entregar" en el mapa y la entrega
  await mesero.getByRole('link', { name: 'Mesas' }).click();
  await expect(tableButton(mesero, '5')).toHaveAccessibleName(/Lista para entregar/);
  await tableButton(mesero, '5').click();
  await mesero.getByRole('button', { name: 'Marcar entregado' }).click();
  await expect(mesero.getByRole('button', { name: 'Marcar entregado' })).toHaveCount(0);
});

test('la caja hace el corte del turno anterior y abre uno nuevo (QA-041, QA-046)', async () => {
  await caja.getByRole('button', { name: 'Hacer corte' }).click();
  const corte = caja.getByRole('dialog', { name: /^Corte/ });
  await corte.getByRole('radio', { name: 'Solo el total' }).click();
  await corte.getByRole('textbox', { name: 'Efectivo contado' }).fill('500');
  await corte.getByRole('textbox', { name: 'Comentario' }).fill('Conteo de la prueba E2E');
  await corte.getByRole('button', { name: 'Cerrar turno e imprimir corte' }).click();
  await waitForPrint(caja, /CORTE DE CAJA/);

  // Abrir turno con fondo (solo en línea)
  await expect(caja.getByRole('heading', { name: /^Abrir turno/ })).toBeVisible();
  await caja.getByRole('textbox', { name: 'Fondo inicial (efectivo en el cajón)' }).fill('300');
  await caja.getByRole('button', { name: 'Abrir turno' }).click();
  const shift = caja.getByRole('complementary', { name: 'Turno de caja' });
  await expect(shift.getByRole('heading', { name: /^Turno/ })).toBeVisible();
  await expect(shift).toContainText(txt('Q 300.00'));
});

test('la caja divide la cuenta y cobra en efectivo con vuelto y con tarjeta + factura a CF', async () => {
  await caja.getByRole('link', { name: 'Cobrar Mesa 5' }).click();
  await expect(caja.getByRole('heading', { name: 'Cuentas · Mesa 5' })).toBeVisible();

  // Dividir: nueva cuenta y mover el café (QA-019)
  await caja.getByRole('button', { name: 'Nueva cuenta' }).click();
  await expect(caja.getByRole('button', { name: 'Renombrar Cuenta 2' })).toBeVisible();
  await caja.getByRole('checkbox', { name: 'Marcar 1 × Café de olla' }).check();
  await caja.getByRole('combobox', { name: /^Mover/ }).selectOption({ label: 'Cuenta 2' });
  await caja.getByRole('button', { name: 'Mover', exact: true }).click();
  const bill1 = caja
    .getByRole('listitem')
    .filter({ has: caja.getByRole('button', { name: 'Cobrar Cuenta 1' }) });
  const bill2 = caja
    .getByRole('listitem')
    .filter({ has: caja.getByRole('button', { name: 'Cobrar Cuenta 2' }) });
  await expect(bill1).toContainText(txt('Q 103.00'));
  await expect(bill2).toContainText(txt('Q 12.00'));

  // Cuenta 2 en efectivo: Q20 sobre Q12 = vuelto Q8, recibo sin factura (QA-022)
  await bill2.getByRole('button', { name: 'Cobrar Cuenta 2' }).click();
  const pay2 = caja.getByRole('dialog', { name: 'Cobrar Cuenta 2' });
  await pay2.getByRole('radio', { name: '0 %', exact: true }).click();
  await pay2.getByRole('switch', { name: 'Factura electrónica' }).click();
  await pay2.getByRole('textbox', { name: 'Efectivo recibido' }).fill('20');
  await expect(pay2.getByText(txt('Vuelto Q 8.00'))).toBeVisible();
  await pay2.getByRole('button', { name: txt('Cobrar Q 12.00') }).click();
  const receipt = await waitForPrint(caja, /Café de olla/);
  expect(receipt).not.toContain('FACTURA');
  await expect(caja.getByRole('listitem').filter({ hasText: 'Cuenta 2' })).toContainText('Pagada');

  // Cuenta 1 con tarjeta y referencia, factura electrónica a CF (FEL simulado, Docs/22)
  await caja.getByRole('button', { name: 'Cobrar Cuenta 1' }).click();
  const pay1 = caja.getByRole('dialog', { name: 'Cobrar Cuenta 1' });
  await pay1.getByRole('radio', { name: '0 %', exact: true }).click();
  await pay1.getByRole('radio', { name: 'Tarjeta' }).click();
  await expect(pay1.getByRole('button', { name: /^Cobrar Q/ })).toBeDisabled(); // pide referencia
  await pay1.getByRole('textbox', { name: 'Referencia' }).fill('4242');
  await expect(pay1.getByRole('switch', { name: 'Factura electrónica' })).toBeChecked();
  await expect(pay1.getByRole('textbox', { name: 'NIT o CUI' })).toHaveValue('CF');
  await pay1.getByRole('button', { name: txt('Cobrar Q 103.00') }).click();
  const invoice = await waitForPrint(caja, /Receptor: CF/);
  expect(invoice).toContain('FACTURA');
  expect(invoice).toContain('Tarjeta (Ref. 4242)');
  expect(invoice).toContain('SIN VALIDEZ FISCAL');

  // Todas pagadas: vuelve a Caja y la mesa queda libre
  await caja.waitForURL(/\/caja$/);
  await expect(caja.getByRole('link', { name: 'Cobrar Mesa 5' })).toHaveCount(0);
  await mesero.getByRole('link', { name: 'Mesas' }).click();
  await expect(tableButton(mesero, '5')).toHaveAccessibleName(/Libre/);
});

test('factura electrónica a un NIT válido con el nombre de la SAT (FEL simulado)', async () => {
  await mesero.goto('/mesero');
  await openTable(mesero, '6', 1);
  await mesero.getByRole('button', { name: 'Tomar pedido' }).click();
  await tapProduct(mesero, 'agua', 'Agua pura');
  await mesero.getByRole('button', { name: 'Enviar a cocina' }).click();
  await expect(mesero.getByRole('listitem').filter({ hasText: 'Cuenta 1' })).toContainText(
    txt('Q 10.00'),
  );

  await caja.getByRole('link', { name: 'Cobrar Mesa 6' }).click();
  await caja.getByRole('button', { name: 'Cobrar Cuenta 1' }).click();
  const pay = caja.getByRole('dialog', { name: 'Cobrar Cuenta 1' });
  await pay.getByRole('radio', { name: '0 %', exact: true }).click();
  await pay.getByRole('button', { name: 'Exacto' }).click();
  // NIT válido (dígito verificador módulo 11); el simulador responde con un nombre
  await pay.getByRole('textbox', { name: 'NIT o CUI' }).fill('1234567-9');
  await pay.getByRole('button', { name: 'Buscar el nombre en la SAT' }).click();
  await expect(pay.getByRole('textbox', { name: 'Nombre en la factura' })).toHaveValue(
    /CONTRIBUYENTE DE PRUEBA/,
  );
  await pay.getByRole('button', { name: txt('Cobrar Q 10.00') }).click();
  const invoice = await waitForPrint(caja, /CONTRIBUYENTE DE PRUEBA/);
  expect(invoice).toContain('FACTURA');
  expect(invoice).toMatch(/12345679/);
  await caja.waitForURL(/\/caja$/);
});

test('corte de caja: el efectivo contado cuadra con lo cobrado (PR-001, QA-046)', async () => {
  // Fondo Q300 + efectivo Q12 (café) + Q10 (agua) = Q322
  await caja.getByRole('button', { name: 'Hacer corte' }).click();
  const corte = caja.getByRole('dialog', { name: /^Corte/ });
  await corte.getByRole('textbox', { name: 'Q 200.00' }).fill('1');
  await corte.getByRole('textbox', { name: 'Q 100.00' }).fill('1');
  await corte.getByRole('textbox', { name: 'Q 20.00' }).fill('1');
  await corte.getByRole('textbox', { name: 'Q 1.00' }).fill('2');
  await expect(corte.getByText(txt('Q 322.00'), { exact: true })).toBeVisible();
  await corte.getByRole('button', { name: 'Cerrar turno e imprimir corte' }).click();
  const printedCorte = await waitForPrint(
    caja,
    /CORTE DE CAJA[\s\S]*Efectivo contado\s+Q\s*322\.00/,
  );
  expect(printedCorte).toMatch(/Efectivo esperado\s+Q\s*322\.00/);
  expect(printedCorte).toMatch(/DIFERENCIA\s+Q\s*0\.00/);
  await expect(caja.getByRole('heading', { name: /^Abrir turno/ })).toBeVisible();
});
