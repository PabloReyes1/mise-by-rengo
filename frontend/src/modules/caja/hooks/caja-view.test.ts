import { describe, expect, it } from 'vitest';
import {
  askedForBill,
  cashDifference,
  matchesBillSearch,
  pendingSum,
  pendingTotal,
  sortToCharge,
} from './caja-view.js';

const occ = (
  openedAt: string,
  bills: { status: 'ABIERTA' | 'PRECUENTA' | 'PAGADA' | 'ELIMINADA'; total: string }[],
) => ({ openedAt, bills });

describe('pendingTotal', () => {
  it('suma solo las cuentas abiertas o con pre-cuenta', () => {
    const o = occ('2026-12-06T10:00:00Z', [
      { status: 'ABIERTA', total: '100.50' },
      { status: 'PRECUENTA', total: '20.25' },
      { status: 'PAGADA', total: '999.00' },
      { status: 'ELIMINADA', total: '5.00' },
    ]);
    expect(pendingTotal(o)).toBe('120.75');
  });
  it('sin cuentas es cero', () => {
    expect(pendingTotal(occ('2026-12-06T10:00:00Z', []))).toBe('0.00');
  });
  it('pendingSum suma varias mesas', () => {
    expect(
      pendingSum([
        occ('x', [{ status: 'ABIERTA', total: '10.00' }]),
        occ('x', [{ status: 'PRECUENTA', total: '0.05' }]),
      ]),
    ).toBe('10.05');
  });
});

describe('askedForBill y sortToCharge', () => {
  const a = occ('2026-12-06T10:00:00Z', [{ status: 'ABIERTA', total: '1.00' }]);
  const b = occ('2026-12-06T11:00:00Z', [{ status: 'PRECUENTA', total: '1.00' }]);
  const c = occ('2026-12-06T09:00:00Z', [{ status: 'ABIERTA', total: '1.00' }]);
  const d = occ('2026-12-06T08:00:00Z', [
    { status: 'PAGADA', total: '1.00' },
    { status: 'PRECUENTA', total: '1.00' },
  ]);
  it('detecta la pre-cuenta', () => {
    expect(askedForBill(a)).toBe(false);
    expect(askedForBill(b)).toBe(true);
  });
  it('primero las que pidieron cuenta y luego las más antiguas', () => {
    expect(sortToCharge([a, b, c, d])).toEqual([d, b, c, a]);
  });
  it('no cambia la lista original', () => {
    const list = [a, b];
    sortToCharge(list);
    expect(list).toEqual([a, b]);
  });
});

describe('matchesBillSearch', () => {
  const bill = { folio: '000516', where: 'Mesa 4', name: 'Cuenta 1' };
  it('busca por folio sin ceros ni #', () => {
    expect(matchesBillSearch(bill, '516')).toBe(true);
    expect(matchesBillSearch(bill, '#00516')).toBe(true);
    expect(matchesBillSearch(bill, '517')).toBe(false);
  });
  it('busca por mesa y nombre sin mayúsculas ni acentos', () => {
    expect(matchesBillSearch(bill, 'mesa 4')).toBe(true);
    expect(matchesBillSearch({ ...bill, name: 'José' }, 'jose')).toBe(true);
    expect(matchesBillSearch(bill, 'mesa 5')).toBe(false);
  });
  it('vacío encuentra todo y aguanta folio nulo', () => {
    expect(matchesBillSearch({ ...bill, folio: null }, '  ')).toBe(true);
    expect(matchesBillSearch({ ...bill, folio: null }, 'cuenta')).toBe(true);
  });
});

describe('cashDifference', () => {
  it('faltan', () => {
    expect(cashDifference('475.00', '500.00')).toEqual({
      kind: 'faltan',
      signed: '-25.00',
      amount: '25.00',
    });
  });
  it('sobran', () => {
    expect(cashDifference('510.00', '500.00')).toEqual({
      kind: 'sobran',
      signed: '10.00',
      amount: '10.00',
    });
  });
  it('cuadra', () => {
    expect(cashDifference('500', '500.00')).toEqual({
      kind: 'cuadra',
      signed: '0.00',
      amount: '0.00',
    });
  });
});
