// Casos que necesitan equipo real: quedan registrados y saltados (Docs/14 §7 y §11).
// La impresión se prueba con la impresión simulada de support/app.ts (texto del ticket).
import { test } from '@playwright/test';

test.describe('equipo real', () => {
  test.skip(
    true,
    'Necesita la impresora térmica y los equipos reales: prueba manual (Docs/14 §7, R-01)',
  );

  test('comanda, pre-cuenta, recibo y corte en impresora térmica de 58 y 80 mm', () => {});
  test('impresión directa ePOS por la red desde Android e iPhone', () => {});
  test('sonido del KDS en la pantalla real de cocina', () => {});
});
