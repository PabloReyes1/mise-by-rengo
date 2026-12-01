import { sendOrderRequestSchema } from '@mise/shared/contracts/orders';
import { describe, expect, it } from 'vitest';
import {
  addLine,
  draftCount,
  draftLineTotal,
  draftTotal,
  EMPTY_DRAFT,
  removeLine,
  setQuantity,
  toLocalOrder,
  toSendOrder,
  isLocalOrder,
  type DraftLine,
} from './order-draft.js';

const ID = (n: number) => `01JD4K7P00000000000000000${n}`;

const churrasco = (key: string, extra: Partial<DraftLine> = {}): DraftLine => ({
  key,
  productId: ID(1),
  name: 'Churrasco',
  unitPrice: '95.00',
  quantity: 1,
  modifiers: [
    { modifierId: ID(2), name: 'Término medio', priceDelta: '0.00' },
    { modifierId: ID(3), name: 'Aguacate', priceDelta: '8.00' },
  ],
  note: '',
  ...extra,
});

describe('combos en el borrador (SC-51)', () => {
  const combo = (key: string, bebida: string): DraftLine => ({
    key,
    productId: ID(7),
    name: 'Menú del día',
    unitPrice: '75.00',
    quantity: 1,
    modifiers: [],
    note: '',
    components: [
      {
        comboGroupId: ID(8),
        productId: ID(1),
        name: 'Churrasco',
        priceDelta: '10.00',
        modifiers: [],
      },
      {
        comboGroupId: ID(9),
        productId: bebida,
        name: 'Horchata',
        priceDelta: '0.00',
        modifiers: [{ modifierId: ID(3), name: 'Grande', priceDelta: '5.00' }],
      },
    ],
  });

  it('el total suma los extras del combo y de sus modificadores', () => {
    // 75 + 10 + 0 + 5 = 90
    expect(draftLineTotal(combo('a', ID(2)))).toBe('90.00');
  });

  it('dos combos iguales se juntan; con otra bebida son dos líneas', () => {
    let d = addLine(EMPTY_DRAFT, combo(ID(4), ID(2)));
    d = addLine(d, combo(ID(5), ID(2)));
    expect(d.lines).toHaveLength(1);
    d = addLine(d, combo(ID(6), ID(5)));
    expect(d.lines).toHaveLength(2);
  });

  it('la ronda manda los componentes con sus modificadores', () => {
    const body = toSendOrder(addLine(EMPTY_DRAFT, combo(ID(4), ID(2))), {
      id: ID(1),
      occupancyId: ID(2),
      billId: ID(3),
      now: new Date('2026-11-23T12:00:00Z'),
    });
    expect(sendOrderRequestSchema.parse(body).items[0]!.components).toEqual([
      { comboGroupId: ID(8), productId: ID(1), priceDelta: '10.00', modifiers: [] },
      {
        comboGroupId: ID(9),
        productId: ID(2),
        priceDelta: '0.00',
        modifiers: [{ modifierId: ID(3), priceDelta: '5.00' }],
      },
    ]);
  });
});

describe('borrador del pedido', () => {
  it('junta líneas iguales y separa las distintas', () => {
    let d = addLine(EMPTY_DRAFT, churrasco(ID(4)));
    // Mismos modificadores en otro orden: es la misma línea
    d = addLine(d, churrasco(ID(5), { modifiers: [...churrasco('x').modifiers].reverse() }));
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]!.quantity).toBe(2);
    // Con nota es otra línea
    d = addLine(d, churrasco(ID(6), { note: ' sin cebolla ' }));
    expect(d.lines).toHaveLength(2);
    expect(d.lines[1]!.note).toBe('sin cebolla');
    expect(draftCount(d)).toBe(3);
  });

  it('totales como el servidor: (95 + 8) × 2 = 206', () => {
    const d = addLine(EMPTY_DRAFT, churrasco(ID(4), { quantity: 2 }));
    expect(draftLineTotal(d.lines[0]!)).toBe('206.00');
    expect(draftTotal(addLine(d, { ...churrasco(ID(5)), productId: ID(9), modifiers: [] }))).toBe(
      '301.00',
    );
  });

  it('cantidad 0 quita la línea; no pasa de 99', () => {
    let d = addLine(EMPTY_DRAFT, churrasco(ID(4)));
    d = setQuantity(d, ID(4), 150);
    expect(d.lines[0]!.quantity).toBe(99);
    expect(setQuantity(d, ID(4), 0).lines).toHaveLength(0);
    expect(removeLine(d, ID(4)).lines).toHaveLength(0);
  });

  it('arma una ronda que cumple el contrato de POST /api/orders', () => {
    const d = addLine(EMPTY_DRAFT, churrasco(ID(4), { note: 'bien caliente' }));
    const body = toSendOrder(d, {
      id: ID(7),
      occupancyId: ID(8),
      billId: ID(9),
      now: new Date('2026-11-22T20:00:00Z'),
    });
    expect(sendOrderRequestSchema.parse(body)).toMatchObject({
      items: [{ id: ID(4), billId: ID(9), quantity: 1, unitPrice: '95.00', note: 'bien caliente' }],
    });
  });
});

describe('copia local sin conexión (doc 17 §5, arreglo 1)', () => {
  it('la ronda local trae los mismos ids, nombres, totales y queda "Sin enviar"', () => {
    const draft = addLine(EMPTY_DRAFT, churrasco(ID(4), { quantity: 2 }));
    const body = toSendOrder(draft, {
      id: ID(5),
      occupancyId: ID(6),
      billId: ID(7),
      now: new Date('2026-11-23T12:00:00Z'),
    });
    const local = toLocalOrder(draft, body, { roundNumber: 2, userId: ID(8) });
    expect(local).toMatchObject({ id: ID(5), roundNumber: 2, status: 'ENVIADO', folio: null });
    // (95 + 0 + 8) × 2 = 206; por unidad, modificadores 8
    expect(local.items[0]).toMatchObject({
      id: ID(4),
      productName: 'Churrasco',
      modifiersTotal: '8.00',
      lineTotal: '206.00',
      billId: ID(7),
    });
    expect(isLocalOrder(local)).toBe(true);
    expect(isLocalOrder({ folio: '000001' })).toBe(false);
    // Sin conexión lleva el folio temporal del dispositivo y sigue siendo local (Docs/09 §5)
    const offline = toLocalOrder(
      draft,
      { ...body, tempFolio: 'M3-0005' },
      { roundNumber: 2, userId: ID(8) },
    );
    expect(offline.tempFolio).toBe('M3-0005');
    expect(isLocalOrder(offline)).toBe(true);
  });
});
