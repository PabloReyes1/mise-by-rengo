// Comanda desde el mesero (Docs/11 §4.1, #14 del plan): se imprime con el diálogo del sistema al
// enviar la ronda (también sin conexión, desde el borrador) y se puede reimprimir por ronda.
import type { FloorTable, Occupancy } from '@mise/shared/contracts/floor';
import type { Order, OrderItem } from '@mise/shared/contracts/orders';
import type { QrComanda } from '@mise/shared/contracts/sync';
import { makeQrTexts } from '../../../core/offline/index.js';
import { sessionStore } from '../../../core/session/index.js';
import { formatDateTime, type Regional } from '../../../core/format/index.js';
import {
  cancellationDocument,
  comandaDocument,
  type PrintDocument,
  type ComandaItem,
} from '../../../core/print/index.js';
import { isLocalOrder } from '../hooks/order-draft.js';

/** "5 + 6 · Salón" para la comanda; null en para llevar. */
export function comandaTable(occ: Occupancy, zones: { name: string; tables: FloorTable[] }[]) {
  for (const z of zones) {
    const t = z.tables.find((x) => x.id === occ.tableId);
    if (t) return `${[t.name, ...occ.mergedTables.map((m) => m.name)].join(' + ')} · ${z.name}`;
  }
  return null;
}

const fromItem = (i: OrderItem): ComandaItem => ({
  quantity: i.quantity,
  name: i.productName,
  modifiers: i.modifiers.map((m) => m.name),
  components: i.components.map((c) => ({
    name: c.name,
    modifiers: c.modifiers.map((m) => m.name),
  })),
  note: i.note,
});

interface Context {
  occupancy: Occupancy;
  table: string | null;
  regional: Regional;
  /** Imprime con la plantilla COMANDA (useTicketPrinter) */
  print: (doc: PrintDocument) => Promise<void>;
}

function common(ctx: Context) {
  return {
    table: ctx.table,
    customerName: ctx.occupancy.customerName,
    customerPhone: ctx.occupancy.customerPhone,
    waiterName: ctx.occupancy.waiterName,
    guests: ctx.occupancy.tableId ? ctx.occupancy.guests : null,
  };
}

/**
 * Copia de la ronda para pasarla por QR a la pantalla de cocina sin conexión (Docs/09 §6.5).
 * null si el dispositivo no está emparejado.
 */
export function comandaQrPayload(
  order: Order,
  ctx: Pick<Context, 'occupancy' | 'table'>,
): QrComanda | null {
  const device = sessionStore.getDevice();
  if (!device) return null;
  const items = order.items.filter((i) => i.status !== 'CANCELADO');
  if (items.length === 0) return null;
  return {
    kind: 'K',
    branchId: device.branchId,
    deviceId: device.deviceId,
    createdAt: new Date().toISOString(),
    order: {
      id: order.id,
      occupancyId: order.occupancyId,
      roundNumber: order.roundNumber,
      tempFolio: order.tempFolio,
      table: ctx.table,
      customerName: ctx.occupancy.customerName,
      waiterName: ctx.occupancy.waiterName,
      guests: ctx.occupancy.tableId ? ctx.occupancy.guests : null,
      sentAt: order.sentAt,
      items: items.map((i) => ({
        id: i.id,
        quantity: i.quantity,
        name: i.productName,
        modifiers: i.modifiers.map((m) => m.name),
        components: i.components.map((c) => ({
          name: c.name,
          modifiers: c.modifiers.map((m) => m.name),
        })),
        note: i.note,
      })),
    },
  };
}

/** Textos del QR de la ronda; null si no se pudo armar (sin llave todavía). */
export async function comandaQrTexts(
  order: Order,
  ctx: Pick<Context, 'occupancy' | 'table'>,
): Promise<string[] | null> {
  const payload = comandaQrPayload(order, ctx);
  if (!payload) return null;
  try {
    return await makeQrTexts(payload);
  } catch {
    return null;
  }
}

/**
 * Imprime la comanda de una ronda. Si solo existe en el celular (enviada sin conexión), lleva el
 * folio temporal y, al pie, el QR para la pantalla de cocina (Docs/09 §6.5).
 */
export function printOrderComanda(order: Order, ctx: Context): void {
  const local = isLocalOrder(order);
  const doc = comandaDocument({
    ...common(ctx),
    folio: order.folio ?? order.tempFolio ?? 'SIN CONEXIÓN',
    tempFolio: order.folio ? order.tempFolio : null,
    roundNumber: order.roundNumber,
    sentAt: formatDateTime(order.sentAt, ctx.regional),
    items: order.items.filter((i) => i.status !== 'CANCELADO').map(fromItem),
  });
  if (!local) {
    void ctx.print(doc);
    return;
  }
  void comandaQrTexts(order, ctx).then((qrCodes) =>
    ctx.print(
      qrCodes
        ? {
            ...doc,
            lines: [
              ...doc.lines,
              { kind: 'rule' },
              {
                kind: 'text',
                text: 'SIN CONEXIÓN: escanea en la pantalla de cocina',
                align: 'center',
                bold: true,
              },
            ],
            qrCodes,
          }
        : doc,
    ),
  );
}

/** Comanda de cancelación de un ítem (Docs/11 §4.1). */
export function printCancellation(
  input: { order: Order | undefined; item: OrderItem; reason: string; cancelledBy: string },
  ctx: Context,
): void {
  void ctx.print(
    cancellationDocument({
      folio: input.order?.folio ?? input.order?.tempFolio ?? '—',
      table: ctx.table,
      cancelledAt: formatDateTime(new Date().toISOString(), ctx.regional),
      cancelledBy: input.cancelledBy,
      reason: input.reason,
      item: fromItem(input.item),
    }),
  );
}
