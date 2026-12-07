import { describe, expect, it } from 'vitest';
import { allDayCounts } from './kds-all-day.js';
import type { KdsView } from './kds-offline.js';

type Item = KdsView['items'][number];

const item = (
  productName: string,
  quantity: number,
  status: Item['status'] = 'ENVIADO',
  components: string[] = [],
): Item =>
  ({
    id: `${productName}-${Math.random()}`,
    productName,
    quantity,
    status,
    components: components.map((name, n) => ({
      comboGroupId: `g${n}`,
      productId: `p${n}`,
      name,
      priceDelta: '0.00',
      modifiers: [],
    })),
  }) as unknown as Item;

const order = (id: string, status: KdsView['status'], items: Item[]): KdsView =>
  ({ id, status, items }) as unknown as KdsView;

describe('"Todo el día" del KDS (Docs/18 §6c)', () => {
  it('suma las unidades pendientes de cada producto entre pedidos', () => {
    const list = [
      order('a', 'ENVIADO', [item('Pupusa', 3), item('Horchata', 1)]),
      order('b', 'EN_PREPARACION', [item('Pupusa', 2), item('Café', 1)]),
    ];
    expect(allDayCounts(list)).toEqual([
      { name: 'Pupusa', quantity: 5, orders: 2 },
      { name: 'Café', quantity: 1, orders: 1 },
      { name: 'Horchata', quantity: 1, orders: 1 },
    ]);
  });

  it('no cuenta pedidos listos ni ítems listos, entregados o cancelados', () => {
    const list = [
      order('a', 'LISTO', [item('Pupusa', 4, 'LISTO')]),
      order('b', 'EN_PREPARACION', [
        item('Pupusa', 1, 'LISTO'),
        item('Pupusa', 2, 'CANCELADO'),
        item('Pupusa', 1, 'ENTREGADO'),
        item('Pupusa', 1, 'EN_PREPARACION'),
      ]),
    ];
    expect(allDayCounts(list)).toEqual([{ name: 'Pupusa', quantity: 1, orders: 1 }]);
  });

  it('de un combo cuenta sus componentes por la cantidad del combo', () => {
    const list = [order('a', 'ENVIADO', [item('Combo 1', 2, 'ENVIADO', ['Hamburguesa', 'Papas'])])];
    expect(allDayCounts(list)).toEqual([
      { name: 'Hamburguesa', quantity: 2, orders: 1 },
      { name: 'Papas', quantity: 2, orders: 1 },
    ]);
  });

  it('sin pendientes devuelve una lista vacía', () => {
    expect(allDayCounts([])).toEqual([]);
  });
});
