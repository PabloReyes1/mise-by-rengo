// Pre-cuenta sin conexión con QR para cobrarla en caja (Docs/09 §6.2 y §6.5). Los montos salen
// de los ítems que tiene el celular (también los enviados sin conexión), no del total guardado
// de la cuenta, que puede no incluirlos todavía.
import type { Bill } from '@mise/shared/contracts/billing';
import type { OrderItem } from '@mise/shared/contracts/orders';
import type { QrPrecuenta } from '@mise/shared/contracts/sync';
import { fromCents, sumMoney, toCents } from '@mise/shared/domain/billing';
import { makeQrTexts } from '../../../core/offline/index.js';
import { sessionStore } from '../../../core/session/index.js';

/** Subtotal, descuento y total con los ítems del celular. */
export function localBillTotals(bill: Bill, items: OrderItem[]) {
  const live = items.filter((i) => i.status !== 'CANCELADO');
  const subtotal = sumMoney(live.map((i) => i.lineTotal));
  const discount = bill.discountTotal;
  const total = fromCents(Math.max(0, toCents(subtotal) - toCents(discount)));
  return { live, subtotal, discount, total };
}

export function precuentaQrPayload(
  bill: Bill,
  items: OrderItem[],
  ctx: { where: string; waiterName: string; detail: (i: OrderItem) => string },
): QrPrecuenta | null {
  const device = sessionStore.getDevice();
  const t = localBillTotals(bill, items);
  if (!device || t.live.length === 0) return null;
  return {
    kind: 'P',
    branchId: device.branchId,
    deviceId: device.deviceId,
    createdAt: new Date().toISOString(),
    bill: {
      id: bill.id,
      occupancyId: bill.occupancyId,
      name: bill.name,
      where: ctx.where,
      waiterName: ctx.waiterName,
      tempFolio: null,
      items: t.live.map((i) => ({
        id: i.id,
        quantity: i.quantity,
        name: i.productName,
        detail: ctx.detail(i).slice(0, 300),
        lineTotal: i.lineTotal,
      })),
      subtotal: t.subtotal,
      discount: t.discount,
      total: t.total,
    },
  };
}

/** Textos del QR; null si no hay llave todavía o la cuenta está vacía. */
export async function precuentaQrTexts(
  ...args: Parameters<typeof precuentaQrPayload>
): Promise<string[] | null> {
  const payload = precuentaQrPayload(...args);
  if (!payload) return null;
  try {
    return await makeQrTexts(payload);
  } catch {
    return null;
  }
}
