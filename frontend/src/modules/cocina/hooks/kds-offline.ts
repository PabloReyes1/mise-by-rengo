// KDS sin conexión (Docs/09 §6.5, §8 y §9). Dueño: Deniscito.
// - Las acciones (aceptar, listo, regresar) van por la outbox: sin conexión se ven al momento y se
//   envían al volver.
// - Un pedido recibido por QR es una copia local ("POR QR"). Lo que cocina hace con ella se guarda
//   en la copia; cuando el original llega del servidor, se envían esas acciones y la copia se borra.
import type { KdsOrder } from '@mise/shared/contracts/kitchen';
import type { OrderStatus } from '@mise/shared/domain/orders';
import type { QrComanda } from '@mise/shared/contracts/sync';

export type KdsAction =
  | { kind: 'accept'; orderId: string }
  | { kind: 'ready'; orderId: string }
  | { kind: 'recall'; orderId: string }
  | { kind: 'itemReady'; orderId: string; itemId: string };

/** Pedido del KDS con marcas de cómo llegó. */
export type KdsView = KdsOrder & {
  /** Copia recibida por QR que todavía no llega del servidor */
  viaQr?: boolean;
};

/** Lo que cocina hizo con una copia por QR. */
export interface CopyState {
  status: Extract<OrderStatus, 'ENVIADO' | 'EN_PREPARACION' | 'LISTO'>;
  acceptedAt: string | null;
  readyAt: string | null;
  readyItemIds: string[];
}

export const NEW_COPY: CopyState = {
  status: 'ENVIADO',
  acceptedAt: null,
  readyAt: null,
  readyItemIds: [],
};

const RANK: Partial<Record<OrderStatus, number>> = {
  ENVIADO: 0,
  EN_PREPARACION: 1,
  LISTO: 2,
  ENTREGADO: 3,
  CANCELADO: 4,
};

/** Aplica una acción al pedido en pantalla (también a uno del servidor sin conexión). */
export function applyAction(order: KdsOrder, action: KdsAction, at: string): KdsOrder {
  switch (action.kind) {
    case 'accept':
      return order.status === 'ENVIADO'
        ? { ...order, status: 'EN_PREPARACION', acceptedAt: at }
        : order;
    case 'ready':
      return {
        ...order,
        status: 'LISTO',
        readyAt: at,
        items: order.items.map((i) =>
          i.status === 'CANCELADO' || i.status === 'LISTO' || i.status === 'ENTREGADO'
            ? i
            : { ...i, status: 'LISTO', readyAt: at },
        ),
      };
    case 'recall':
      return order.status === 'LISTO'
        ? { ...order, status: 'EN_PREPARACION', readyAt: null }
        : order;
    case 'itemReady': {
      const items = order.items.map((i) =>
        i.id === action.itemId && i.status !== 'CANCELADO'
          ? { ...i, status: 'LISTO' as const, readyAt: at }
          : i,
      );
      // Como en el servidor: marcar un ítem acepta el pedido y, si ya no queda nada, queda listo
      const pending = items.some((i) => i.status === 'ENVIADO' || i.status === 'EN_PREPARACION');
      return {
        ...order,
        items,
        status: pending ? 'EN_PREPARACION' : 'LISTO',
        acceptedAt: order.acceptedAt ?? at,
        readyAt: pending ? order.readyAt : at,
      };
    }
  }
}

/** Estado de la copia después de una acción; `itemIds`, los ítems de la copia. */
export function applyToCopy(
  state: CopyState,
  action: KdsAction,
  at: string,
  itemIds: string[],
): CopyState {
  switch (action.kind) {
    case 'accept':
      return state.status === 'ENVIADO'
        ? { ...state, status: 'EN_PREPARACION', acceptedAt: at }
        : state;
    case 'ready':
      return { ...state, status: 'LISTO', acceptedAt: state.acceptedAt ?? at, readyAt: at };
    case 'recall':
      return state.status === 'LISTO'
        ? { ...state, status: 'EN_PREPARACION', readyAt: null }
        : state;
    case 'itemReady': {
      const readyItemIds = [...new Set([...state.readyItemIds, action.itemId])];
      const all = itemIds.every((id) => readyItemIds.includes(id));
      return {
        ...state,
        status: all ? 'LISTO' : 'EN_PREPARACION',
        acceptedAt: state.acceptedAt ?? at,
        readyAt: all ? at : state.readyAt,
        readyItemIds,
      };
    }
  }
}

/** La copia por QR como pedido del KDS. */
export function copyToKdsOrder(payload: QrComanda, state: CopyState): KdsView {
  const o = payload.order;
  const items = o.items.map((i) => {
    const ready = state.status === 'LISTO' || state.readyItemIds.includes(i.id);
    return {
      id: i.id,
      orderId: o.id,
      billId: o.id,
      productId: i.id,
      productName: i.name,
      quantity: i.quantity,
      unitPrice: '0.00',
      modifiersTotal: '0.00',
      lineTotal: '0.00',
      note: i.note,
      status: ready ? ('LISTO' as const) : ('ENVIADO' as const),
      modifiers: i.modifiers.map((name, n) => ({
        modifierId: `${i.id}-m${n}`,
        name,
        priceDelta: '0.00',
      })),
      components: i.components.map((c, n) => ({
        comboGroupId: `${i.id}-c${n}`,
        productId: `${i.id}-c${n}`,
        name: c.name,
        priceDelta: '0.00',
        modifiers: c.modifiers.map((name, k) => ({
          modifierId: `${i.id}-c${n}-m${k}`,
          name,
          priceDelta: '0.00',
        })),
      })),
      splitFromId: null,
      readyAt: ready ? state.readyAt : null,
      cancelledAt: null,
      version: 0,
    };
  });
  return {
    id: o.id,
    occupancyId: o.occupancyId,
    roundNumber: o.roundNumber,
    folio: null,
    tempFolio: o.tempFolio,
    status: state.status,
    sentBy: payload.deviceId,
    sentAt: o.sentAt,
    acceptedAt: state.acceptedAt,
    readyAt: state.readyAt,
    deliveredAt: null,
    deliveredAuto: false,
    syncedLate: false,
    printedAt: null,
    items,
    version: 0,
    table: o.table,
    orderTypeCode: o.table ? 'MESA' : 'PARA_LLEVAR',
    customerName: o.customerName,
    waiterId: payload.deviceId,
    waiterName: o.waiterName,
    guests: o.guests ?? 0,
    viaQr: true,
  };
}

/**
 * Cuando el original llega del servidor: qué acciones hay que enviar para que quede como cocina
 * lo dejó en la copia. Si el servidor ya va más adelante (otro lo marcó), no se envía nada de eso.
 */
export function reconcileActions(state: CopyState, server: KdsOrder): KdsAction[] {
  const id = server.id;
  const actions: KdsAction[] = [];
  if ((RANK[server.status] ?? 0) >= 2) return actions;
  if (state.status === 'LISTO') {
    if (server.status === 'ENVIADO') actions.push({ kind: 'accept', orderId: id });
    actions.push({ kind: 'ready', orderId: id });
    return actions;
  }
  if (state.status === 'EN_PREPARACION' && server.status === 'ENVIADO') {
    actions.push({ kind: 'accept', orderId: id });
  }
  for (const itemId of state.readyItemIds) {
    const item = server.items.find((i) => i.id === itemId);
    if (item && (item.status === 'ENVIADO' || item.status === 'EN_PREPARACION')) {
      actions.push({ kind: 'itemReady', orderId: id, itemId });
    }
  }
  return actions;
}

/** Une la cola del servidor con las copias por QR que todavía no llegan, por hora de envío. */
export function mergeQueue(server: KdsOrder[], copies: KdsView[]): KdsView[] {
  const known = new Set(server.map((o) => o.id));
  return [...server, ...copies.filter((c) => !known.has(c.id))].sort(
    (a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt),
  );
}
