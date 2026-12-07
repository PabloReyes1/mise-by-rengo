// Cálculos de la pantalla de caja (Docs/18 §6c, Caja): qué falta cobrar en cada mesa, cuáles
// pidieron la cuenta, en qué orden se listan, el buscador de pagadas y la diferencia del corte.
// Funciones puras: sin React ni red, para probarlas solas.
import type { BillStatus } from '@mise/shared/contracts/floor';
import { fromCents, toCents } from '@mise/shared/domain/billing';

interface BillLike {
  status: BillStatus;
  total: string;
}

interface OccupancyLike {
  openedAt: string;
  bills: readonly BillLike[];
}

/** Lo que falta cobrar: la suma de las cuentas que no están pagadas ni eliminadas. */
export function pendingTotal(occupancy: Pick<OccupancyLike, 'bills'>): string {
  return fromCents(
    occupancy.bills
      .filter((b) => b.status === 'ABIERTA' || b.status === 'PRECUENTA')
      .reduce((sum, b) => sum + toCents(b.total), 0),
  );
}

/** La mesa pidió la cuenta: alguna cuenta tiene la pre-cuenta impresa. */
export function askedForBill(occupancy: Pick<OccupancyLike, 'bills'>): boolean {
  return occupancy.bills.some((b) => b.status === 'PRECUENTA');
}

/** Orden de "Por cobrar": primero las que pidieron la cuenta y, dentro, las más antiguas. */
export function sortToCharge<T extends OccupancyLike>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    const asked = Number(askedForBill(b)) - Number(askedForBill(a));
    if (asked !== 0) return asked;
    return Date.parse(a.openedAt) - Date.parse(b.openedAt);
  });
}

/** Total de lo que falta cobrar en varias mesas. */
export function pendingSum(list: readonly Pick<OccupancyLike, 'bills'>[]): string {
  return fromCents(list.reduce((sum, o) => sum + toCents(pendingTotal(o)), 0));
}

const normalize = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/#/g, '').trim();

/**
 * Buscador de "Pagadas hoy" por folio, mesa o nombre de la cuenta. Sin acentos ni mayúsculas;
 * "516" encuentra el folio 000516 y "mesa 4" encuentra "Mesa 4".
 */
export function matchesBillSearch(
  bill: { folio: string | null; where: string; name: string },
  query: string,
): boolean {
  const q = normalize(query);
  if (!q) return true;
  const haystack = normalize(`${bill.folio ?? ''} ${bill.where} ${bill.name}`);
  // Frase completa: "mesa 5" no debe encontrar el folio 000516 de la Mesa 4
  return haystack.includes(q.replace(/\s+/g, ' '));
}

export type CashDifferenceKind = 'cuadra' | 'faltan' | 'sobran';

export interface CashDifference {
  kind: CashDifferenceKind;
  /** Diferencia con signo (contado − esperado), ej. "-25.00" o "10.00" */
  signed: string;
  /** Valor absoluto, para decir "Faltan Q 25.00" */
  amount: string;
}

/** Diferencia del corte: contado contra esperado, con signo y en palabras (nunca solo color). */
export function cashDifference(counted: string, expected: string): CashDifference {
  const cents = toCents(counted) - toCents(expected);
  return {
    kind: cents === 0 ? 'cuadra' : cents < 0 ? 'faltan' : 'sobran',
    signed: cents < 0 ? `-${fromCents(-cents)}` : fromCents(cents),
    amount: fromCents(Math.abs(cents)),
  };
}
