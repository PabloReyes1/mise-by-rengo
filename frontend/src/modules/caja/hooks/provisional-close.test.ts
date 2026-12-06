import type { CashMovement, ShiftDetail } from '@mise/shared/contracts/cash';
import { newId } from '@mise/shared/domain/ids';
import { describe, expect, it } from 'vitest';
import {
  applyMovementLocally,
  localExpected,
  localFinalReport,
  localStartReport,
} from './provisional-close.js';

const shift: ShiftDetail = {
  id: newId(),
  cashRegisterId: newId(),
  status: 'ABIERTO',
  openedBy: newId(),
  openedByName: 'Carlos',
  openedAt: '2026-11-30T14:00:00.000Z',
  openingFloat: '500.00',
  depositsTotal: '0.00',
  withdrawalsTotal: '0.00',
  cashSalesTotal: '300.00',
  expectedCash: '800.00',
  movements: [],
};

const movement = (type: CashMovement['type'], amount: string): CashMovement => ({
  id: newId(),
  shiftId: shift.id,
  type,
  amount,
  reasonId: null,
  reasonName: null,
  note: null,
  userName: 'Carlos',
  authorizedByName: null,
  at: '2026-11-30T18:00:00.000Z',
});

describe('corte sin conexión (PA-042)', () => {
  it('un retiro guardado sin conexión ya cuenta en el turno y en el esperado', () => {
    const s = applyMovementLocally(shift, movement('RETIRO', '100.00'));
    expect(s).toMatchObject({ withdrawalsTotal: '100.00', expectedCash: '700.00' });
    expect(s.movements).toHaveLength(1);
    // Repetido no cuenta dos veces
    expect(applyMovementLocally(s, s.movements[0]!)).toBe(s);
  });

  it('el esperado suma el efectivo cobrado por QR y resta los reversos', () => {
    const s = {
      ...applyMovementLocally(shift, movement('DEPOSITO', '50.00')),
      movements: [movement('DEPOSITO', '50.00'), movement('REVERSO_REAPERTURA', '20.00')],
    };
    // 500 + 300 + 24 + 50 − 0 − 20
    expect(localExpected(s, ['24.00'])).toBe('854.00');
  });

  it('a ciegas no muestra el esperado, pero lo manda; al cerrar queda la diferencia', () => {
    const start = localStartReport('Caja 1', shift, '800.00', false);
    expect(start).toMatchObject({ expectedCash: null, provisionalExpectedCash: '800.00' });
    const final = localFinalReport(start, {
      expected: '800.00',
      counted: '790.00',
      counts: [],
      comment: 'Faltan 10',
      closedAt: '2026-11-30T22:00:00.000Z',
      closedByName: 'Carlos',
    });
    expect(final).toMatchObject({
      status: 'CERRADO_PROVISIONAL',
      expectedCash: '800.00',
      difference: '-10.00',
      closedOffline: true,
    });
  });
});
