import type { MenuResponse } from '@mise/shared/contracts/catalog';
import { newId } from '@mise/shared/domain/ids';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { toApiId, toDbId } from '../../core/ids.js';
import { resetDb } from '../../core/test-db.js';
import { createUser, prisma, setupFixture } from '../../core/test-app.js';
import { createPairingCode } from '../auth/index.js';

type Headers = Record<string, string>;
let app: App;
let branchId: string;
let admin: Headers;
let menu: MenuResponse;
let methods: { id: string; kind: string }[];
let registerId: string;

async function loginAs(username: string, password: string): Promise<Headers> {
  const { code } = await createPairingCode(prisma, { branchId: toDbId(branchId) });
  const device = (
    await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code, name: 'Caja', type: 'CASH' },
    })
  ).json();
  const session = (
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-device-id': device.deviceId, 'x-device-token': device.deviceToken },
      payload: { username, password },
    })
  ).json();
  return { authorization: `Bearer ${session.accessToken}`, 'x-device-id': device.deviceId };
}
const post = (url: string, payload: object) =>
  app.inject({ method: 'POST', url, headers: admin, payload });
const method = (kind: string) => methods.find((m) => m.kind === kind)!.id;
const cafe = () => menu.products.find((p) => p.name === 'Café de olla')!;

interface BillDto {
  id: string;
  version: number;
  total: string;
}

/** Mesa con una ronda de cafés (Q12 c/u) en la Cuenta 1. */
async function tableWithCoffee(name: string, quantity = 2) {
  const zone = (await post('/api/zones', { name: `Zona ${name}` })).json();
  const table = (await post('/api/tables', { zoneId: zone.id, name, capacity: 4 })).json();
  const occ = (
    await post('/api/occupancies', {
      id: newId(),
      tableId: table.id,
      orderTypeCode: 'MESA',
      guests: 2,
    })
  ).json();
  await post('/api/orders', {
    id: newId(),
    occupancyId: occ.id,
    clientSentAt: new Date().toISOString(),
    items: [
      {
        id: newId(),
        billId: occ.bills[0].id,
        productId: cafe().id,
        quantity,
        unitPrice: cafe().price,
      },
    ],
  });
  const bills = (
    await app.inject({ method: 'GET', url: `/api/occupancies/${occ.id}/bills`, headers: admin })
  ).json<BillDto[]>();
  return { tableId: table.id as string, occupancyId: occ.id as string, bill: bills[0]! };
}
const openShift = () =>
  post('/api/shifts', { id: newId(), cashRegisterId: registerId, openingFloat: '100.00' });
const card = (amount: string) => ({
  id: newId(),
  methodId: method('CARD'),
  amount,
  reference: '004512',
});

beforeEach(async () => {
  ({ app, branchId } = await setupFixture({
    rateLimits: { pairPerMinute: 1000, loginPerMinute: 1000 },
  }));
  admin = await loginAs('dev', 'desarrollo-local');
  menu = (await app.inject({ method: 'GET', url: '/api/menu', headers: admin })).json();
  methods = (
    await app.inject({ method: 'GET', url: '/api/payment-methods', headers: admin })
  ).json();
  registerId = (
    await app.inject({ method: 'GET', url: '/api/cash-registers', headers: admin })
  ).json()[0].id;
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('cobrar (Docs/05 pasos 11 y 12)', () => {
  it('pago mixto con cambio: cuenta pagada con folio, mesa libre y el efectivo va al turno', async () => {
    const shift = (await openShift()).json();
    const { tableId, bill } = await tableWithCoffee('5');
    expect(bill.total).toBe('24.00');
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      cashRegisterId: registerId,
      payments: [
        card('10.00'),
        { id: newId(), methodId: method('CASH'), amount: '14.00', tendered: '20.00' },
      ],
    });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r.bill).toMatchObject({ status: 'PAGADA', customerNit: 'CF' });
    expect(r.bill.folio).toMatch(/^\d{6}$/);
    expect(r).toMatchObject({ totalPaid: '24.00', change: '6.00', occupancyClosed: true });
    const table = await prisma.diningTable.findUniqueOrThrow({ where: { id: toDbId(tableId) } });
    expect(table).toMatchObject({ status: 'LIBRE', currentOccupancyId: null });
    const summary = (
      await app.inject({ method: 'GET', url: `/api/shifts/${shift.id}`, headers: admin })
    ).json();
    expect(summary).toMatchObject({ cashSalesTotal: '14.00', expectedCash: '114.00' });
  });

  it('si falta dinero lo dice; la tarjeta pide referencia', async () => {
    const { bill } = await tableWithCoffee('5');
    const short = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      payments: [card('20.00')],
    });
    expect(short.json().error.message).toMatch(/Faltan 4\.00/);
    const noRef = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      payments: [{ id: newId(), methodId: method('CARD'), amount: '24.00' }],
    });
    expect(noRef.json().error.message).toMatch(/referencia/);
  });

  it('sin turno abierto no se cobra en efectivo, pero sí con tarjeta', async () => {
    const { bill } = await tableWithCoffee('5');
    const cash = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      payments: [{ id: newId(), methodId: method('CASH'), amount: '24.00', tendered: '24.00' }],
    });
    expect(cash.json().error.message).toMatch(/turno abierto/);
    const byCard = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      payments: [card('24.00')],
    });
    expect(byCard.statusCode).toBe(200);
  });

  it('la tarjeta cobrada desde el celular (sin caja) se anota en la caja principal y sale en su corte (SC-59)', async () => {
    const shift = (await openShift()).json();
    const { bill } = await tableWithCoffee('5');
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      version: bill.version,
      payments: [card('24.00')],
    });
    expect(res.statusCode).toBe(200);
    const row = await prisma.bill.findUniqueOrThrow({ where: { id: toDbId(bill.id) } });
    expect(row.cashRegisterId && toApiId(row.cashRegisterId)).toBe(registerId);
    expect(row.shiftId && toApiId(row.shiftId)).toBe(shift.id);
    const report = (
      await app.inject({ method: 'GET', url: `/api/shifts/${shift.id}/report`, headers: admin })
    ).json();
    expect(report.salesByMethod).toEqual([expect.objectContaining({ count: 1, amount: '24.00' })]);
  });

  it('repetir el mismo cobro devuelve el mismo recibo sin duplicar pagos', async () => {
    const { bill } = await tableWithCoffee('5');
    const body = { tipAmount: '0.00', version: bill.version, payments: [card('24.00')] };
    const a = (await post(`/api/bills/${bill.id}/pay`, body)).json();
    const b = (await post(`/api/bills/${bill.id}/pay`, body)).json();
    expect(b.bill.folio).toBe(a.bill.folio);
    expect(await prisma.payment.count()).toBe(1);
  });

  it('con dos cuentas, pagar una no cierra la mesa', async () => {
    const { occupancyId, bill } = await tableWithCoffee('5');
    const second = (
      await post(`/api/occupancies/${occupancyId}/bills`, { id: newId(), name: 'Cuenta 2' })
    ).json();
    await post('/api/orders', {
      id: newId(),
      occupancyId,
      clientSentAt: new Date().toISOString(),
      items: [
        {
          id: newId(),
          billId: second.id,
          productId: cafe().id,
          quantity: 1,
          unitPrice: cafe().price,
        },
      ],
    });
    const r = (
      await post(`/api/bills/${bill.id}/pay`, {
        tipAmount: '0.00',
        version: bill.version,
        payments: [card('24.00')],
      })
    ).json();
    expect(r.occupancyClosed).toBe(false);
    const occ = await prisma.occupancy.findUniqueOrThrow({ where: { id: toDbId(occupancyId) } });
    expect(occ.status).toBe('ABIERTA');
  });

  it('propina: solo si el restaurante registra propinas', async () => {
    const { bill } = await tableWithCoffee('5');
    const body = (tip: string) => ({
      tipAmount: tip,
      version: bill.version,
      payments: [card((24 + Number(tip)).toFixed(2))],
    });
    const denied = (await post(`/api/bills/${bill.id}/pay`, body('2.40'))).json();
    expect(denied.error.message).toMatch(/propinas/);
    await prisma.clientSettings.updateMany({ data: { tipsEnabled: true, tipSuggestedPct: 10 } });
    const ok = (await post(`/api/bills/${bill.id}/pay`, body('2.40'))).json();
    // total incluye la propina: ventas netas = total − propina (Docs/12 §1)
    expect(ok.bill).toMatchObject({ tipAmount: '2.40', total: '26.40', status: 'PAGADA' });
  });
});

describe('reabrir cuentas pagadas en efectivo (Docs/05 paso 14, RF-069)', () => {
  const reopenReason = async () =>
    (await prisma.reason.findFirstOrThrow({ where: { type: 'REOPEN_BILL' } })).id;

  async function payCash() {
    const shift = (await openShift()).json();
    const { bill } = await tableWithCoffee('5');
    const paid = (
      await post(`/api/bills/${bill.id}/pay`, {
        tipAmount: '0.00',
        version: bill.version,
        payments: [{ id: newId(), methodId: method('CASH'), amount: '24.00', tendered: '50.00' }],
      })
    ).json();
    return { shift, paid };
  }

  it('revierte los pagos, registra el reverso en el turno abierto y la cuenta vuelve a cobrarse con folio nuevo', async () => {
    const { shift, paid } = await payCash();
    const res = await post(`/api/bills/${paid.bill.id}/reopen`, {
      reasonId: toApiId(await reopenReason()),
      version: paid.bill.version,
    });
    expect(res.statusCode).toBe(200);
    const bill = await prisma.bill.findUniqueOrThrow({ where: { id: toDbId(paid.bill.id) } });
    expect(bill).toMatchObject({ status: 'ABIERTA', folio: null, reopenCount: 1 });
    expect(await prisma.payment.count({ where: { status: 'REVERTIDO' } })).toBe(1);
    const summary = (
      await app.inject({ method: 'GET', url: `/api/shifts/${shift.id}`, headers: admin })
    ).json();
    // 100 de fondo + 24 cobrado − 24 de reverso = 100
    expect(summary).toMatchObject({ cashSalesTotal: '24.00', expectedCash: '100.00' });
    const today = (
      await app.inject({ method: 'GET', url: '/api/bills/today', headers: admin })
    ).json();
    expect(today.reopened.map((b: { id: string }) => b.id)).toEqual([paid.bill.id]);
    const again = (
      await post(`/api/bills/${paid.bill.id}/pay`, {
        tipAmount: '0.00',
        version: bill.version,
        payments: [{ id: newId(), methodId: method('CASH'), amount: '24.00' }],
      })
    ).json();
    expect(again.bill.status).toBe('PAGADA');
    expect(again.bill.folio).not.toBe(paid.bill.folio);
  });

  it('con tarjeta no se reabre (PA-051)', async () => {
    const { bill } = await tableWithCoffee('5');
    const paid = (
      await post(`/api/bills/${bill.id}/pay`, {
        tipAmount: '0.00',
        version: bill.version,
        payments: [card('24.00')],
      })
    ).json();
    await openShift();
    const res = await post(`/api/bills/${paid.bill.id}/reopen`, {
      reasonId: toApiId(await reopenReason()),
      version: paid.bill.version,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('REOPEN_NOT_ALLOWED');
  });

  it('sin turno abierto no se puede reabrir', async () => {
    const { shift, paid } = await payCash();
    await post(`/api/shifts/${shift.id}/close`, { countedCash: '124.00' });
    const res = await post(`/api/bills/${paid.bill.id}/reopen`, {
      reasonId: toApiId(await reopenReason()),
      version: paid.bill.version,
    });
    expect(res.json().error.message).toMatch(/turno abierto/);
  });
});

describe('cobro de una pre-cuenta tomada por QR (Docs/09 §6.2 y §6.5)', () => {
  const itemsOf = async (billId: string) =>
    (
      await prisma.orderItem.findMany({
        where: { billId: toDbId(billId), status: { not: 'CANCELADO' } },
        select: { id: true },
      })
    ).map((i) => toApiId(i.id));
  const conflicts = () =>
    app.inject({ method: 'GET', url: '/api/sync/conflicts', headers: admin }).then((r) => r.json());

  it('coincide: se cobra sin revisar la versión y sin conflicto', async () => {
    const { bill } = await tableWithCoffee('20');
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('24.00')],
      version: 99,
      fromQr: { total: '24.00', itemIds: await itemsOf(bill.id) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().bill.status).toBe('PAGADA');
    expect(await conflicts()).toEqual([]);
  });

  it('ítems agregados después de la pre-cuenta pasan a otra cuenta y queda el conflicto', async () => {
    const { occupancyId, bill } = await tableWithCoffee('21');
    const qrItems = await itemsOf(bill.id);
    // Después de la pre-cuenta, el mesero agrega otro café
    await post('/api/orders', {
      id: newId(),
      occupancyId,
      clientSentAt: new Date().toISOString(),
      items: [
        {
          id: newId(),
          billId: bill.id,
          productId: cafe().id,
          quantity: 1,
          unitPrice: cafe().price,
        },
      ],
    });
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('24.00')],
      version: 0,
      fromQr: { total: '24.00', itemIds: qrItems },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().bill).toMatchObject({ status: 'PAGADA', total: '24.00' });
    const bills = (
      await app.inject({
        method: 'GET',
        url: `/api/occupancies/${occupancyId}/bills`,
        headers: admin,
      })
    ).json<(BillDto & { name: string; status: string })[]>();
    const pending = bills.find((b) => b.name === 'Pendiente — conflicto');
    expect(pending).toMatchObject({ status: 'ABIERTA', total: '12.00' });
    const list = await conflicts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: 'ITEM_EN_CUENTA_PAGADA', status: 'ABIERTO' });
    expect(list[0].summary).toContain('Q12.00');
  });

  it('si los ítems de la pre-cuenta todavía no llegan, no se cobra (QR_ITEMS_PENDING)', async () => {
    const { bill } = await tableWithCoffee('25');
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('24.00')],
      version: 0,
      fromQr: { total: '24.00', itemIds: [...(await itemsOf(bill.id)), newId()] },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('QR_ITEMS_PENDING');
    expect(await conflicts()).toEqual([]);
  });

  it('si se cobró otro monto, se registra como se cobró y queda DIFERENCIA_DE_PAGO', async () => {
    const { bill } = await tableWithCoffee('22');
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('20.00')],
      version: 0,
      fromQr: { total: '20.00', itemIds: await itemsOf(bill.id) },
    });
    expect(res.statusCode).toBe(200);
    const [c] = await conflicts();
    expect(c).toMatchObject({ type: 'DIFERENCIA_DE_PAGO' });
    expect(c.detail).toMatchObject({ due: '24.00', applied: '20.00' });
  });

  it('una cuenta que ya estaba pagada: PAGO_DUPLICADO, una sola vez aunque se reenvíe', async () => {
    const { bill } = await tableWithCoffee('23');
    const itemIds = await itemsOf(bill.id);
    const paid = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('24.00')],
      version: bill.version,
    });
    expect(paid.statusCode).toBe(200);
    const body = {
      tipAmount: '0.00',
      payments: [card('24.00')],
      version: 0,
      fromQr: { total: '24.00', itemIds },
    };
    expect((await post(`/api/bills/${bill.id}/pay`, body)).statusCode).toBe(200);
    expect((await post(`/api/bills/${bill.id}/pay`, body)).statusCode).toBe(200);
    const list = await conflicts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: 'PAGO_DUPLICADO' });
    // Sin QR sigue siendo un error
    const again = await post(`/api/bills/${bill.id}/pay`, {
      ...body,
      fromQr: undefined,
      payments: [card('24.00')],
    });
    expect(again.json().error.code).toBe('BILL_PAID');
  });

  it('efectivo cobrado por QR antes de un corte sin conexión: va a ese turno y el corte cuadra', async () => {
    const shift = (await openShift()).json();
    const { bill } = await tableWithCoffee('26');
    // La caja cobró Q24 en efectivo por QR y luego hizo el corte sin conexión: esperaba 124
    const closed = await post(`/api/shifts/${shift.id}/close`, {
      countedCash: '124.00',
      provisional: { expectedCash: '124.00', closedAt: new Date().toISOString() },
    });
    expect(closed.json()).toMatchObject({ expectedCash: '100.00' });
    expect((await conflicts())[0]).toMatchObject({ type: 'CORTE_DIFERENTE' });
    // Al volver, sube el cobro: no hay turno abierto, pero va al que se cerró sin conexión
    const res = await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [{ id: newId(), methodId: method('CASH'), amount: '24.00', tendered: '24.00' }],
      cashRegisterId: registerId,
      version: 0,
      fromQr: { total: '24.00', itemIds: await itemsOf(bill.id) },
    });
    expect(res.statusCode).toBe(200);
    const report = (
      await app.inject({ method: 'GET', url: `/api/shifts/${shift.id}/report`, headers: admin })
    ).json();
    expect(report).toMatchObject({ expectedCash: '124.00', difference: '0.00' });
    expect(await conflicts()).toEqual([]);
  });

  it('el gerente lo resuelve con una nota y sale de los abiertos', async () => {
    const { bill } = await tableWithCoffee('24');
    await post(`/api/bills/${bill.id}/pay`, {
      tipAmount: '0.00',
      payments: [card('20.00')],
      version: 0,
      fromQr: { total: '20.00', itemIds: await itemsOf(bill.id) },
    });
    const [c] = await conflicts();
    const count = await app.inject({
      method: 'GET',
      url: '/api/sync/conflicts/count',
      headers: admin,
    });
    expect(count.json()).toEqual({ open: 1 });
    const bad = await post(`/api/sync/conflicts/${c.id}/resolve`, {
      resolution: 'ACEPTADO',
      note: '',
    });
    expect(bad.statusCode).toBe(400);
    const ok = await post(`/api/sync/conflicts/${c.id}/resolve`, {
      resolution: 'ACEPTADO',
      note: 'El cliente pagó Q4 en efectivo aparte',
    });
    expect(ok.statusCode).toBe(204);
    expect(await conflicts()).toEqual([]);
    const done = (
      await app.inject({
        method: 'GET',
        url: '/api/sync/conflicts?status=RESUELTO',
        headers: admin,
      })
    ).json();
    expect(done[0]).toMatchObject({ resolution: 'ACEPTADO', resolvedByName: expect.any(String) });
    expect(
      (await post(`/api/sync/conflicts/${c.id}/resolve`, { resolution: 'DESCARTADO', note: 'x' }))
        .statusCode,
    ).toBe(400);
  });
});

describe('captura de contingencia en papel (Docs/09 §10.2)', () => {
  const churrasco = () => menu.products.find((p) => p.name === 'Churrasco')!;
  const paperAt = () => new Date(Date.now() - 3 * 3_600_000).toISOString();
  const capture = (number: number, at: string, headers: Headers = admin) =>
    app.inject({
      method: 'POST',
      url: '/api/occupancies',
      headers,
      payload: {
        id: newId(),
        orderTypeCode: 'MESA',
        guests: 2,
        customerName: `Mesa 3 · papel Nº ${number}`,
        paper: { number, at },
      },
    });

  it('entra entregada, con la hora del papel, y el efectivo va al turno abierto', async () => {
    const shift = (await openShift()).json();
    const at = paperAt();
    const res = await capture(12, at);
    expect(res.statusCode).toBe(201);
    const occ = res.json();
    expect(occ).toMatchObject({ tableId: null, paperNumber: 12, openedAt: at });

    // El churrasco pide término: en el papel va en la nota y no se exige
    const order = await post('/api/orders', {
      id: newId(),
      occupancyId: occ.id,
      clientSentAt: new Date().toISOString(),
      items: [
        {
          id: newId(),
          billId: occ.bills[0].id,
          productId: churrasco().id,
          quantity: 1,
          unitPrice: '80.00',
          note: 'Término medio',
        },
      ],
    });
    expect(order.statusCode).toBe(201);
    expect(order.json()).toMatchObject({ status: 'ENTREGADO', sentAt: at });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: toDbId(order.json().id) } });
    expect(row.source).toBe('PAPER');

    const bills = (
      await app.inject({ method: 'GET', url: `/api/occupancies/${occ.id}/bills`, headers: admin })
    ).json<BillDto[]>();
    const pay = await post(`/api/bills/${bills[0]!.id}/pay`, {
      tipAmount: '0.00',
      version: bills[0]!.version,
      cashRegisterId: registerId,
      payments: [{ id: newId(), methodId: method('CASH'), amount: '80.00' }],
    });
    expect(pay.statusCode).toBe(200);
    expect(pay.json()).toMatchObject({ occupancyClosed: true });
    const bill = await prisma.bill.findUniqueOrThrow({ where: { id: toDbId(bills[0]!.id) } });
    expect(bill.paidAt?.toISOString()).toBe(at);
    const summary = (
      await app.inject({ method: 'GET', url: `/api/shifts/${shift.id}`, headers: admin })
    ).json();
    expect(summary).toMatchObject({ cashSalesTotal: '80.00' });

    // El día de negocio es local: se pide de ayer a mañana
    const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const report = (
      await app.inject({
        method: 'GET',
        url: `/api/reports/RPT-062?from=${day(-1)}&to=${day(1)}`,
        headers: admin,
      })
    ).json();
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      number: 12,
      place: 'Mesa 3 · papel Nº 12',
      status: 'Cobrada',
      total: '80.00',
      folio: bill.folio,
    });
  });

  it('el mismo número no se captura dos veces; el mesero no captura; la hora no es futura', async () => {
    expect((await capture(7, paperAt())).statusCode).toBe(201);
    const again = await capture(7, paperAt());
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatchObject({ code: 'PAPER_ALREADY_CAPTURED' });

    const future = await capture(8, new Date(Date.now() + 3_600_000).toISOString());
    expect(future.json().error.message).toMatch(/futura/);

    await createUser('ana', 'Mesero', { password: 'clave-mesero-1' });
    const waiter = await loginAs('ana', 'clave-mesero-1');
    expect((await capture(9, paperAt(), waiter)).statusCode).toBe(403);
  });
});
