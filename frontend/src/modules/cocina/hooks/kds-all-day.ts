// "Todo el día" del KDS (Docs/18 §6c, como el "All day" de Toast y Square): cuántas unidades de
// cada producto faltan entre todos los pedidos activos, para cocinar por tanda. Dueño: Deniscito.
import type { KdsView } from './kds-offline.js';

export interface AllDayLine {
  name: string;
  quantity: number;
  /** En cuántos pedidos aparece */
  orders: number;
}

const PENDING = new Set(['ENVIADO', 'EN_PREPARACION']);

/**
 * Unidades pendientes por producto: solo pedidos nuevos o en preparación y, dentro de ellos, los
 * ítems que no están listos, entregados ni cancelados. De un combo se cuentan sus componentes
 * (es lo que se cocina). Ordenado de más a menos unidades y luego por nombre.
 */
export function allDayCounts(orders: KdsView[]): AllDayLine[] {
  const lines = new Map<string, { quantity: number; orders: Set<string> }>();
  const add = (name: string, quantity: number, orderId: string) => {
    const key = name.trim();
    const line = lines.get(key) ?? { quantity: 0, orders: new Set<string>() };
    line.quantity += quantity;
    line.orders.add(orderId);
    lines.set(key, line);
  };
  for (const order of orders) {
    if (!PENDING.has(order.status)) continue;
    for (const item of order.items) {
      if (!PENDING.has(item.status)) continue;
      if (item.components.length > 0) {
        for (const c of item.components) add(c.name, item.quantity, order.id);
      } else {
        add(item.productName, item.quantity, order.id);
      }
    }
  }
  return [...lines.entries()]
    .map(([name, l]) => ({ name, quantity: l.quantity, orders: l.orders.size }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es'));
}
