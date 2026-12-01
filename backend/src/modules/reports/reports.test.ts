// Dashboard y reportes (Docs/12) contra la base real: un día con una mesa dividida en dos cuentas
// con descuento, un para llevar del mesero, una cancelación y un turno de caja.
import type { MenuResponse } from '@mise/shared/contracts/catalog';
import type { Dashboard, ReportResult } from '@mise/shared/contracts/reports';
import { newId } from '@mise/shared/domain/ids';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { newDbId, toApiId, toDbId } from '../../core/ids.js';
import { createUser, prisma, setupFixture } from '../../core/test-app.js';
import { resetDb } from '../../core/test-db.js';
import { createPairingCode } from '../auth/index.js';
import { previousRange } from './catalog.js';

type Headers = Record<string, string>;
let app: App;
let branchId: string;
let admin: Headers;
let waiter: Headers;
let today: string;

async function loginAs(username: string, password: string): Promise<Headers> {
  const { code } = await createPairingCode(prisma, { branchId: toDbId(branchId) });
  const device = (
    await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code, name: username, type: 'CASH' },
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
const post = (url: string, headers: Headers, payload: object) =>
  app.inject({ method: 'POST', url, headers, payload });
const get = (url: string, headers: Headers = admin) => app.inject({ method: 'GET', url, headers });
const report = async (code: string, extra = '') =>
  (await get(`/api/reports/${code}?from=${today}&to=${today}${extra}`)).json<ReportResult>();

beforeAll(async () => {
  ({ app, branchId } = await setupFixture({
    rateLimits: { pairPerMinute: 1000, loginPerMinute: 1000 },
  }));
  admin = await loginAs('dev', 'desarrollo-local');
  await createUser('ana', 'Mesero', { password: 'clave-mesero-1' });
  waiter = await loginAs('ana', 'clave-mesero-1');
  await prisma.clientSettings.updateMany({ data: { discountsEnabled: true, tipsEnabled: true } });

  const menu = (await get('/api/menu')).json<MenuResponse>();
  const cafe = menu.products.find((p) => p.name === 'Café de olla')!; // Q12
  const methods = (await get('/api/payment-methods')).json<{ id: string; kind: string }[]>();
  const method = (kind: string) => methods.find((m) => m.kind === kind)!.id;
  const registerId = (await get('/api/cash-registers')).json()[0].id;
  await post('/api/shifts', admin, {
    id: newId(),
    cashRegisterId: registerId,
    openingFloat: '100.00',
  });
  const send = (headers: Headers, occupancyId: string, billId: string, quantity: number) =>
    post('/api/orders', headers, {
      id: newId(),
      occupancyId,
      clientSentAt: new Date().toISOString(),
      items: [{ id: newId(), billId, productId: cafe.id, quantity, unitPrice: cafe.price }],
    }).then((r) => r.json());
  const bills = (occupancyId: string) =>
    get(`/api/occupancies/${occupancyId}/bills`).then((r) =>
      r.json<{ id: string; version: number }[]>(),
    );

  // Mesa 5, 3 comensales, dos cuentas: 2 cafés con 10 % de descuento (21.60) y 1 café (12.00)
  const zone = (await post('/api/zones', admin, { name: 'Salón' })).json();
  const table = (
    await post('/api/tables', admin, { zoneId: zone.id, name: '5', capacity: 4 })
  ).json();
  const occ = (
    await post('/api/occupancies', admin, {
      id: newId(),
      tableId: table.id,
      orderTypeCode: 'MESA',
      guests: 3,
    })
  ).json();
  const second = (
    await post(`/api/occupancies/${occ.id}/bills`, admin, { id: newId(), name: 'Ana' })
  ).json();
  await send(admin, occ.id, occ.bills[0].id, 2);
  await send(admin, occ.id, second.id, 1);
  const reasonId = toApiId(
    (await prisma.reason.findFirstOrThrow({ where: { type: 'DISCOUNT' } })).id,
  );
  await post(`/api/bills/${occ.bills[0].id}/discounts`, admin, {
    id: newId(),
    reasonId,
    target: 'BILL',
    kind: 'PCT',
    value: '10.00',
  });
  const [b1] = await bills(occ.id);
  await post(`/api/bills/${b1!.id}/pay`, admin, {
    tipAmount: '2.00',
    version: b1!.version,
    cashRegisterId: registerId,
    payments: [{ id: newId(), methodId: method('CASH'), amount: '23.60', tendered: '25.00' }],
  });
  const [, b2] = await bills(occ.id);
  await post(`/api/bills/${b2!.id}/pay`, admin, {
    tipAmount: '0.00',
    version: b2!.version,
    payments: [{ id: newId(), methodId: method('CARD'), amount: '12.00', reference: '0001' }],
  });

  // Para llevar de Ana: 1 café, efectivo
  const togo = (
    await post('/api/occupancies', waiter, { id: newId(), orderTypeCode: 'PARA_LLEVAR', guests: 1 })
  ).json();
  await send(waiter, togo.id, togo.bills[0].id, 1);
  const [tb] = await bills(togo.id);
  await post(`/api/bills/${tb!.id}/pay`, admin, {
    tipAmount: '0.00',
    version: tb!.version,
    cashRegisterId: registerId,
    payments: [{ id: newId(), methodId: method('CASH'), amount: '12.00', tendered: '12.00' }],
  });

  // Mesa 7 abierta con un café cancelado
  const t7 = (await post('/api/tables', admin, { zoneId: zone.id, name: '7', capacity: 2 })).json();
  const occ7 = (
    await post('/api/occupancies', admin, {
      id: newId(),
      tableId: t7.id,
      orderTypeCode: 'MESA',
      guests: 2,
    })
  ).json();
  const order7 = await send(admin, occ7.id, occ7.bills[0].id, 1);
  const cancelReason = toApiId(
    (await prisma.reason.findFirstOrThrow({ where: { type: 'CANCEL_ITEM' } })).id,
  );
  await post(`/api/order-items/${order7.items[0].id}/cancel`, admin, { reasonId: cancelReason });

  const [row] = await prisma.$queryRaw<
    { d: Date }[]
  >`SELECT semantic.business_date(now(), ${toDbId(branchId)}::uuid) AS d`;
  today = row!.d.toISOString().slice(0, 10);
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('capa semántica (Docs/07 §5, Docs/12 §1)', () => {
  it('día de negocio con hora de corte: 01:30 del 12 con corte 04:00 es del 11', async () => {
    // 07:30 UTC = 01:30 en Guatemala
    const [r] = await prisma.$queryRaw<{ d: Date }[]>`
      SELECT semantic.business_date('2026-11-12T07:30:00Z'::timestamptz, ${toDbId(branchId)}::uuid) AS d`;
    expect(r!.d.toISOString().slice(0, 10)).toBe('2026-11-11');
  });

  it('periodo anterior de la misma duración', () => {
    expect(previousRange('2026-11-08', '2026-11-14')).toEqual({
      from: '2026-11-01',
      to: '2026-11-07',
    });
  });
});

describe('reportes de ventas', () => {
  it('RPT-001: la mesa con dos cuentas es una sola orden; netas sin propina', async () => {
    const r = await report('RPT-001');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      period: today,
      orders: 2,
      guests: 4,
      gross: '48.00',
      discount: '2.40',
      net: '45.60',
      tips: '2.00',
      avgTicket: '22.80',
    });
  });

  it('RPT-001 por tipo de orden', async () => {
    const r = await report('RPT-001', '&orderType=PARA_LLEVAR');
    expect(r.rows[0]).toMatchObject({ orders: 1, net: '12.00' });
  });

  it('RPT-002: el descuento de la cuenta se prorratea en los productos', async () => {
    const r = await report('RPT-002');
    expect(r.rows).toEqual([
      expect.objectContaining({
        product: 'Café de olla',
        units: '4',
        gross: '48.00',
        discount: '2.40',
        net: '45.60',
        share: 100,
      }),
    ]);
  });

  it('RPT-004: por método de pago (el monto ya es sin cambio)', async () => {
    const r = await report('RPT-004');
    const byMethod = Object.fromEntries(r.rows.map((x) => [x['method'], x['amount']]));
    expect(Object.values(byMethod).sort()).toEqual(['12.00', '35.60']);
    expect(r.totals).toMatchObject({ payments: 3, amount: '47.60' });
  });

  it('RPT-005: por mesero, con sus cancelaciones', async () => {
    const r = await report('RPT-005');
    expect(r.rows.find((x) => x['waiter'] === 'ana')).toMatchObject({ orders: 1, net: '12.00' });
    expect(r.totals).toMatchObject({ orders: 2, cancellations: 1 });
  });

  it('RPT-008: 24 horas, aunque no haya ventas', async () => {
    const r = await report('RPT-008');
    expect(r.rows).toHaveLength(24);
    expect(r.totals).toMatchObject({ net: '45.60' });
  });

  it('RPT-010: comparativo sin ventas antes da variación "—" (null)', async () => {
    const r = await report('RPT-010');
    expect(r.rows[0]).toMatchObject({
      metric: 'Ventas netas',
      current: '45.60',
      previous: '0.00',
      change: null,
    });
  });

  it('RPT-012: detalle de cuentas, también las abiertas', async () => {
    const r = await report('RPT-012');
    expect(r.rows.filter((x) => x['status'] === 'PAGADA')).toHaveLength(3);
    expect(r.rows.some((x) => x['status'] !== 'PAGADA')).toBe(true);
    expect(r.totals).toMatchObject({ total: '47.60', tip: '2.00' });
    const paid = await report('RPT-012', '&status=PAGADA');
    expect(paid.rows).toHaveLength(3);
  });
});

describe('caja, control y costeo', () => {
  it('RPT-030: el turno con sus cobros por método', async () => {
    const r = await report('RPT-030');
    expect(r.rows).toHaveLength(1);
    const cash = r.columns.find((c) => c.label === 'Cobros Efectivo')!;
    expect(r.rows[0]![cash.key]).toBe('35.60');
    expect(r.rows[0]).toMatchObject({ openingFloat: '100.00', status: 'Abierto' });
  });

  it('RPT-033: propinas al mesero de la mesa', async () => {
    const r = await report('RPT-033');
    expect(r.totals).toMatchObject({ tips: '2.00', share: '2.00' });
  });

  it('RPT-040: la cancelación con su monto', async () => {
    const r = await report('RPT-040');
    expect(r.rows).toEqual([
      expect.objectContaining({ product: 'Café de olla', amount: '12.00', afterReady: false }),
    ]);
  });

  it('RPT-042: el descuento de la cuenta cobrada', async () => {
    const r = await report('RPT-042');
    expect(r.rows).toEqual([
      expect.objectContaining({ scope: 'Cuenta', rule: '10 %', amount: '2.40' }),
    ]);
  });

  it('RPT-051: sin recetas, sin margen y lo avisa', async () => {
    const r = await report('RPT-051');
    expect(r.rows[0]).toMatchObject({ product: 'Café de olla', net: '45.60', cost: null });
    expect(r.notes[0]).toMatch(/sin receta/);
  });
});

describe('dashboard del día (Docs/12 §2)', () => {
  it('el administrador ve todo el restaurante', async () => {
    const d = (await get('/api/dashboard/today')).json<Dashboard>();
    expect(d).toMatchObject({
      businessDate: today,
      scope: 'ALL',
      sales: { value: '45.60', previous: '0.00', changePct: null },
      orders: { value: '2' },
      guests: { value: '4' },
      avgTicket: { value: '22.80' },
      openTables: 1,
      tips: '2.00',
    });
    expect(d.topProducts[0]).toMatchObject({ product: 'Café de olla', quantity: '4' });
    expect(d.cancellations.count.value).toBe('1');
    expect(d.discounts.amount.value).toBe('2.40');
  });

  it('el mesero solo ve lo suyo (RF-153)', async () => {
    const d = (await get('/api/dashboard/today', waiter)).json<Dashboard>();
    expect(d).toMatchObject({
      scope: 'OWN',
      sales: { value: '12.00' },
      orders: { value: '1' },
      openTables: 0,
    });
  });
});

describe('sin internet (#23): RPT-060 y RPT-061', () => {
  it('RPT-060 lista los conflictos con su estado y RPT-061 los cortes con su duración', async () => {
    const branch = await prisma.branch.findFirstOrThrow();
    const device = await prisma.device.findFirstOrThrow();
    await prisma.syncConflict.create({
      data: {
        id: newDbId(),
        branchId: branch.id,
        type: 'DIFERENCIA_DE_PAGO',
        entities: {},
        detail: { where: 'Mesa 5', billName: 'Cuenta 1', due: '24.00', applied: '20.00' },
        deviceId: device.id,
      },
    });
    await prisma.connectivityLog.create({
      data: {
        id: newDbId(),
        deviceId: device.id,
        branchId: branch.id,
        offlineFrom: new Date(Date.now() - 600_000),
        offlineTo: new Date(),
        durationS: 600,
        pendingOpsMax: 4,
        networkType: '4g',
      },
    });
    const c = await report('RPT-060');
    expect(c.rows[0]).toMatchObject({
      type: 'Cobro con otro monto',
      where: 'Mesa 5 · Cuenta 1',
      status: 'Por revisar',
    });
    const l = await report('RPT-061');
    expect(l.rows[0]).toMatchObject({ duration: 600, pending: 4, network: '4g' });
    expect(l.totals).toMatchObject({ duration: 600 });
  });
});

describe('permisos y exportación', () => {
  it('el mesero no entra a reportes; el catálogo respeta 💰 y 🔒', async () => {
    expect((await get('/api/reports', waiter)).statusCode).toBe(403);
    const codes = (await get('/api/reports')).json<{ code: string }[]>().map((r) => r.code);
    expect(codes).toContain('RPT-030');
    expect(codes).toContain('RPT-043');
    expect(codes).toHaveLength(26);
  });

  it('sin propinas, RPT-033 no aparece', async () => {
    await prisma.clientSettings.updateMany({ data: { tipsEnabled: false } });
    const codes = (await get('/api/reports')).json<{ code: string }[]>().map((r) => r.code);
    expect(codes).not.toContain('RPT-033');
    expect((await get(`/api/reports/RPT-033?from=${today}&to=${today}`)).statusCode).toBe(404);
    await prisma.clientSettings.updateMany({ data: { tipsEnabled: true } });
  });

  it('opciones de los filtros con la fecha de negocio de hoy', async () => {
    const o = (await get('/api/reports/options')).json();
    expect(o.businessDate).toBe(today);
    expect(o.users.map((u: { name: string }) => u.name)).toContain('ana');
    expect(o.orderTypes.map((t: { code: string }) => t.code)).toContain('PARA_LLEVAR');
    expect(o.registers).toHaveLength(1);
  });

  it('fechas al revés: error de validación', async () => {
    const res = await get('/api/reports/RPT-001?from=2026-11-10&to=2026-11-01');
    expect(res.statusCode).toBe(400);
  });

  it('CSV con BOM y separador; Excel válido', async () => {
    const csv = await get(
      `/api/reports/RPT-001/export?format=csv&separator=;&from=${today}&to=${today}`,
    );
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(csv.body).toContain('Periodo;Órdenes;Comensales');
    expect(csv.body).toContain('45.60');

    const xlsx = await get(`/api/reports/RPT-001/export?format=xlsx&from=${today}&to=${today}`);
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });

  it('todos los reportes corren sin error', async () => {
    const list = (await get('/api/reports')).json<{ code: string }[]>();
    for (const { code } of list) {
      const res = await get(`/api/reports/${code}?from=${today}&to=${today}`);
      expect(res.statusCode, `${code}: ${res.body}`).toBe(200);
    }
  });
});
