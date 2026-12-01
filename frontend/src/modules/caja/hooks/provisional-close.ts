// Corte de caja sin conexión (PA-042, Docs/09 §4.3). Dueño: Deniscito.
// El dispositivo calcula el esperado con lo que conoce: fondo, cobros en efectivo que ya veía,
// depósitos, retiros y reversos del turno (también los guardados sin conexión) y los cobros en
// efectivo por QR que tiene guardados. Lo manda como `provisional`; el servidor recalcula con todo
// lo que llegó y, si no coincide, el gerente ve el conflicto CORTE_DIFERENTE.
import type { CashMovement, ShiftDetail, ShiftReport } from '@mise/shared/contracts/cash';
import { fromCents, sumMoney, toCents } from '@mise/shared/domain/billing';

/** Centavos con signo → "-10.00" (fromCents solo acepta positivos). */
export const signedMoney = (cents: number) =>
  `${cents < 0 ? '-' : ''}${fromCents(Math.abs(cents))}`;

/** El movimiento guardado sin conexión ya se ve en el turno y en el esperado. */
export function applyMovementLocally(shift: ShiftDetail, m: CashMovement): ShiftDetail {
  if (shift.movements.some((x) => x.id === m.id)) return shift;
  const plus = (a: string, b: string) => fromCents(toCents(a) + toCents(b));
  const minus = (a: string, b: string) => signedMoney(toCents(a) - toCents(b));
  return {
    ...shift,
    movements: [...shift.movements, m],
    depositsTotal:
      m.type === 'DEPOSITO' ? plus(shift.depositsTotal, m.amount) : shift.depositsTotal,
    withdrawalsTotal:
      m.type === 'RETIRO' ? plus(shift.withdrawalsTotal, m.amount) : shift.withdrawalsTotal,
    expectedCash:
      shift.expectedCash === null
        ? null
        : m.type === 'DEPOSITO'
          ? plus(shift.expectedCash, m.amount)
          : minus(shift.expectedCash, m.amount),
  };
}

/** Esperado con lo que conoce el dispositivo (más el efectivo cobrado por QR sin subir). */
export function localExpected(shift: ShiftDetail, qrCash: string[]): string {
  const reversals = sumMoney(
    shift.movements.filter((m) => m.type === 'REVERSO_REAPERTURA').map((m) => m.amount),
  );
  return signedMoney(
    toCents(shift.openingFloat) +
      toCents(shift.cashSalesTotal) +
      toCents(sumMoney(qrCash)) +
      toCents(shift.depositsTotal) -
      toCents(shift.withdrawalsTotal) -
      toCents(reversals),
  );
}

const totals = (list: CashMovement[], type: CashMovement['type']) => {
  const rows = list.filter((m) => m.type === type);
  return { count: rows.length, amount: sumMoney(rows.map((m) => m.amount)) };
};

/** Reporte para empezar el corte sin conexión; sin cash.view_expected, a ciegas. */
export function localStartReport(
  registerName: string,
  shift: ShiftDetail,
  expected: string,
  canSeeExpected: boolean,
): ShiftReport {
  return {
    shiftId: shift.id,
    cashRegisterName: registerName,
    status: 'EN_CORTE',
    openedByName: shift.openedByName,
    openedAt: shift.openedAt,
    closedByName: null,
    closedAt: null,
    openingFloat: shift.openingFloat,
    salesByMethod: [],
    totalCollected: '0.00',
    tipsTotal: '0.00',
    cashSales: shift.cashSalesTotal,
    deposits: totals(shift.movements, 'DEPOSITO'),
    withdrawals: totals(shift.movements, 'RETIRO'),
    reversals: totals(shift.movements, 'REVERSO_REAPERTURA'),
    expectedCash: canSeeExpected ? expected : null,
    countedCash: null,
    difference: null,
    comment: null,
    closedOffline: true,
    provisionalExpectedCash: expected,
    counts: [],
    billsPaid: 0,
    discountsTotal: '0.00',
    netSales: '0.00',
  };
}

/** Reporte que se imprime al cerrar sin conexión ("PROVISIONAL — sin sincronizar"). */
export function localFinalReport(
  start: ShiftReport,
  input: {
    expected: string;
    counted: string;
    counts: { denomination: string; quantity: number }[];
    comment: string | null;
    closedAt: string;
    closedByName: string;
  },
): ShiftReport {
  return {
    ...start,
    status: 'CERRADO_PROVISIONAL',
    closedByName: input.closedByName,
    closedAt: input.closedAt,
    expectedCash: input.expected,
    countedCash: input.counted,
    difference: signedMoney(toCents(input.counted) - toCents(input.expected)),
    comment: input.comment,
    counts: input.counts,
  };
}
