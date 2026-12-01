import type { KdsOrder } from '@mise/shared/contracts/kitchen';
import type { QrComanda } from '@mise/shared/contracts/sync';
import { newId } from '@mise/shared/domain/ids';
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyToCopy,
  copyToKdsOrder,
  mergeQueue,
  NEW_COPY,
  reconcileActions,
} from './kds-offline.js';

const AT = '2026-11-30T18:10:00.000Z';

function comanda(): QrComanda {
  return {
    kind: 'K',
    branchId: newId(),
    deviceId: newId(),
    createdAt: AT,
    order: {
      id: newId(),
      occupancyId: newId(),
      roundNumber: 1,
      tempFolio: 'M3-0005',
      table: '5 · Salón',
      customerName: null,
      waiterName: 'Ana',
      guests: 2,
      sentAt: AT,
      items: [
        {
          id: newId(),
          quantity: 2,
          name: 'Churrasco',
          modifiers: ['Término medio'],
          components: [],
          note: null,
        },
        {
          id: newId(),
          quantity: 1,
          name: 'Limonada',
          modifiers: [],
          components: [],
          note: 'Sin hielo',
        },
      ],
    },
  };
}

describe('copia por QR en el KDS (Docs/09 §6.5)', () => {
  it('se ve como un pedido nuevo con el folio temporal y la marca POR QR', () => {
    const c = comanda();
    const view = copyToKdsOrder(c, NEW_COPY);
    expect(view).toMatchObject({
      id: c.order.id,
      status: 'ENVIADO',
      folio: null,
      tempFolio: 'M3-0005',
      table: '5 · Salón',
      viaQr: true,
    });
    expect(view.items.map((i) => i.productName)).toEqual(['Churrasco', 'Limonada']);
    expect(view.items[0]!.modifiers[0]!.name).toBe('Término medio');
  });

  it('aceptar, marcar ítems y queda listo al marcar el último', () => {
    const c = comanda();
    const ids = c.order.items.map((i) => i.id);
    let s = applyToCopy(NEW_COPY, { kind: 'accept', orderId: c.order.id }, AT, ids);
    expect(s.status).toBe('EN_PREPARACION');
    s = applyToCopy(s, { kind: 'itemReady', orderId: c.order.id, itemId: ids[0]! }, AT, ids);
    expect(s.status).toBe('EN_PREPARACION');
    expect(copyToKdsOrder(c, s).items[0]!.status).toBe('LISTO');
    s = applyToCopy(s, { kind: 'itemReady', orderId: c.order.id, itemId: ids[1]! }, AT, ids);
    expect(s.status).toBe('LISTO');
  });

  it('al llegar el original se envía lo que cocina hizo con la copia', () => {
    const c = comanda();
    const ids = c.order.items.map((i) => i.id);
    const server = {
      ...copyToKdsOrder(c, NEW_COPY),
      viaQr: undefined,
      folio: 'C-000131',
    } as KdsOrder;
    expect(reconcileActions(NEW_COPY, server)).toEqual([]);
    const accepted = applyToCopy(NEW_COPY, { kind: 'accept', orderId: c.order.id }, AT, ids);
    expect(reconcileActions(accepted, server)).toEqual([{ kind: 'accept', orderId: c.order.id }]);
    const oneReady = applyToCopy(
      accepted,
      { kind: 'itemReady', orderId: c.order.id, itemId: ids[1]! },
      AT,
      ids,
    );
    expect(reconcileActions(oneReady, server)).toEqual([
      { kind: 'accept', orderId: c.order.id },
      { kind: 'itemReady', orderId: c.order.id, itemId: ids[1] },
    ]);
    const ready = applyToCopy(accepted, { kind: 'ready', orderId: c.order.id }, AT, ids);
    expect(reconcileActions(ready, server)).toEqual([
      { kind: 'accept', orderId: c.order.id },
      { kind: 'ready', orderId: c.order.id },
    ]);
    // Si en el servidor ya está listo (otro lo marcó), no se envía nada
    expect(reconcileActions(ready, { ...server, status: 'LISTO' })).toEqual([]);
  });

  it('la cola une servidor y copias sin repetir, por hora de envío', () => {
    const a = comanda();
    const b = comanda();
    b.order.sentAt = '2026-11-30T18:00:00.000Z';
    const server = { ...copyToKdsOrder(a, NEW_COPY), viaQr: undefined } as KdsOrder;
    const merged = mergeQueue([server], [copyToKdsOrder(a, NEW_COPY), copyToKdsOrder(b, NEW_COPY)]);
    expect(merged.map((o) => o.id)).toEqual([b.order.id, a.order.id]);
    expect(merged[1]!.viaQr).toBeUndefined();
  });
});

describe('acciones del KDS sin conexión', () => {
  it('se ven al momento en la tarjeta', () => {
    const order = { ...copyToKdsOrder(comanda(), NEW_COPY), viaQr: undefined } as KdsOrder;
    const accepted = applyAction(order, { kind: 'accept', orderId: order.id }, AT);
    expect(accepted).toMatchObject({ status: 'EN_PREPARACION', acceptedAt: AT });
    const ready = applyAction(accepted, { kind: 'ready', orderId: order.id }, AT);
    expect(ready.status).toBe('LISTO');
    expect(ready.items.every((i) => i.status === 'LISTO')).toBe(true);
    expect(applyAction(ready, { kind: 'recall', orderId: order.id }, AT).status).toBe(
      'EN_PREPARACION',
    );
    const item = applyAction(
      order,
      { kind: 'itemReady', orderId: order.id, itemId: order.items[0]!.id },
      AT,
    );
    expect(item.status).toBe('EN_PREPARACION');
    expect(item.items[0]!.status).toBe('LISTO');
  });
});
