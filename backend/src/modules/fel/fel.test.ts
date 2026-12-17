// FEL con el simulador (Docs/22 §9): factura al cobrar, rechazo, contingencia, reapertura,
// refacturar, nota de crédito, bolsón y PDF.
import type { MenuResponse } from '@mise/shared/contracts/catalog';
import { newId } from '@mise/shared/domain/ids';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { toApiId, toDbId } from '../../core/ids.js';
import { resetDb } from '../../core/test-db.js';
import { prisma, registerTestDevice, setupFixture } from '../../core/test-app.js';
import { buildLines } from './lib/build.js';
import { isValidGtNit } from './lib/nit.js';
import { amountInWords } from './lib/sat-rules.js';

type Headers = Record<string, string>;
let app: App;
let admin: Headers;
let menu: MenuResponse;
let methods: { id: string; kind: string }[];

const FEL_ENV = {
  FEL_PROVIDER: 'mock',
  FEL_RETRY_MINUTES: '0',
  DIGIFACT_NIT: '12345678',
  DIGIFACT_SELLER_NAME: 'LA FONDA, SOCIEDAD ANONIMA',
  FEL_CF_MAX_TOTAL: '2500',
};

/** NIT con dígito verificador correcto (módulo 11) a partir del cuerpo. */
function nit(body: string) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i + 2);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'K' : check}`;
}

async function loginAs(username: string, password: string): Promise<Headers> {
  const device = await registerTestDevice('CASH', 'Caja');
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
const get = (url: string) => app.inject({ method: 'GET', url, headers: admin });
const method = (kind: string) => methods.find((m) => m.kind === kind)!.id;
const cafe = () => menu.products.find((p) => p.name === 'Café de olla')!;

/** Mesa con cafés (Q12 c/u) en la Cuenta 1. */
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
  const bills = (await get(`/api/occupancies/${occ.id}/bills`)).json();
  return bills[0] as { id: string; version: number; total: string };
}

async function payWithInvoice(invoice: object, opts: { quantity?: number; tip?: string } = {}) {
  await post('/api/shifts', {
    id: newId(),
    cashRegisterId: (await get('/api/cash-registers')).json()[0].id,
    openingFloat: '100.00',
  }).catch(() => undefined);
  const bill = await tableWithCoffee(`M${Math.random().toString(36).slice(2, 6)}`, opts.quantity);
  const tip = opts.tip ?? '0.00';
  const amount = (Number(bill.total) + Number(tip)).toFixed(2);
  return post(`/api/bills/${bill.id}/pay`, {
    tipAmount: tip,
    version: bill.version,
    payments: [{ id: newId(), methodId: method('CASH'), amount, tendered: amount }],
    invoice,
  });
}

beforeEach(async () => {
  ({ app } = await setupFixture({ rateLimits: { loginPerMinute: 1000 }, felEnv: FEL_ENV }));
  await prisma.license.updateMany({
    data: {
      plan: 'PRO_FEL',
      modules: { fel: true, advancedReports: true, recipes: true },
      limits: { felInvoicesPerYear: 2000 },
      felYearStart: new Date('2026-01-01'),
    },
  });
  await prisma.clientSettings.updateMany({ data: { tipsEnabled: true } });
  admin = await loginAs('dev', 'desarrollo-local');
  menu = (await get('/api/menu')).json();
  methods = (await get('/api/payment-methods')).json();
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('biblioteca (copiada de DENGO-POS)', () => {
  it('valida el NIT con módulo 11 y escribe el total en letras', () => {
    expect(isValidGtNit(nit('1234567'))).toBe(true);
    expect(isValidGtNit('1234567-0')).toBe(nit('1234567') === '12345670');
    expect(amountInWords(1610.5)).toBe('MIL SEISCIENTOS DIEZ QUETZALES CON 50/100');
  });

  it('reparte el descuento de la cuenta por línea y cuadra al centavo', () => {
    const lines = buildLines({
      id: 'x',
      invoiceNumber: '1',
      invoiceSeries: null,
      invoiceSeqNumber: null,
      createdAt: new Date(),
      total: 90,
      discount: 10,
      buyerNit: null,
      buyerName: null,
      branch: { name: 'Centro' },
      items: [
        { quantity: 2, unitPrice: 30, total: 60, customName: 'Pepián' },
        { quantity: 1, unitPrice: 40, total: 40, customName: 'Jocón' },
      ],
    });
    const sum = lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0);
    expect(Math.round(sum * 100) / 100).toBe(90);
  });
});

describe('factura al cobrar (RF-280)', () => {
  it('con NIT: certificada, sin la propina, y el recibo trae serie, número y QR', async () => {
    const res = await payWithInvoice(
      { receiverId: nit('7654321'), receiverName: 'Ana López' },
      { tip: '2.40' },
    );
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.invoice).toMatchObject({
      status: 'CERTIFIED',
      docType: 'FACT',
      receiverId: nit('7654321'),
      total: '24.00',
      issuerNit: '12345678',
      issuerName: 'LA FONDA, SOCIEDAD ANONIMA',
    });
    expect(r.invoice.taxTotal).toBe('2.57');
    expect(r.invoice.serie).toBeTruthy();
    expect(r.invoice.qrUrl).toContain('tipo=autorizacion');
    expect(r.invoice.pdfUrl).toMatch(/^\/api\/fel\/doc\/.+\.pdf\?k=/);
    expect(r.bill).toMatchObject({ customerNit: nit('7654321'), customerTaxName: 'Ana López' });
  });

  it('a CF hasta Q2,500; un NIT inválido no deja cobrar', async () => {
    const cf = (await payWithInvoice({ receiverId: 'CF' })).json();
    expect(cf.invoice).toMatchObject({
      status: 'CERTIFIED',
      receiverId: 'CF',
      receiverName: 'Consumidor Final',
    });
    const bad = await payWithInvoice({ receiverId: '1234567-1' });
    expect(bad.json().error.message).toBe('El NIT no es válido');
  });

  it('sin el módulo fel responde MODULE_DISABLED', async () => {
    await prisma.license.updateMany({ data: { modules: { fel: false } } });
    const res = await payWithInvoice({ receiverId: 'CF' });
    expect(res.json().error.code).toBe('MODULE_DISABLED');
  });

  it('rechazo de la SAT: la cuenta se cobra y la factura queda FAILED con el mensaje', async () => {
    const r = (await payWithInvoice({ receiverId: 'CF', receiverName: 'RECHAZAR' })).json();
    expect(r.bill.status).toBe('PAGADA');
    expect(r.invoice).toMatchObject({ status: 'FAILED' });
    expect(r.invoice.error).toMatch(/FEL_RCP302/);
  });
});

describe('contingencia (RF-282)', () => {
  it('certificador caído: número de acceso, PENDING y QR de contingencia', async () => {
    const r = (await payWithInvoice({ receiverId: 'CF', receiverName: 'SIN CONEXION' })).json();
    expect(r.invoice.status).toBe('PENDING');
    expect(r.invoice.accessNumber).toMatch(/^[1-9]\d{8}$/);
    expect(r.invoice.qrUrl).toContain('tipo=contingencia');
  });

  it('el dispositivo cobró sin internet: se certifica con su número y su fecha', async () => {
    const issuedAt = new Date(Date.now() - 3600_000).toISOString();
    const r = (
      await payWithInvoice({
        receiverId: 'CF',
        contingency: { accessNumber: '123456789', issuedAt },
      })
    ).json();
    expect(r.invoice).toMatchObject({ status: 'CERTIFIED', accessNumber: '123456789', issuedAt });
    const periods = (await get('/api/fel/contingencies')).json();
    expect(periods[0]).toMatchObject({ count: 1, certified: 1, notifiedAt: null });
    await post('/api/fel/contingencies/notified', { invoiceIds: periods[0].invoiceIds });
    expect((await get('/api/fel/contingencies')).json()[0].notifiedAt).not.toBeNull();
  });
});

describe('administración (RF-284 a RF-288)', () => {
  it('reabrir la cuenta anula la factura', async () => {
    const r = (await payWithInvoice({ receiverId: 'CF' })).json();
    const reason = await prisma.reason.findFirstOrThrow({ where: { type: 'REOPEN_BILL' } });
    const res = await post(`/api/bills/${r.bill.id}/reopen`, {
      reasonId: toApiId(reason.id),
      version: r.bill.version,
    });
    expect(res.statusCode).toBe(200);
    const inv = await prisma.invoice.findFirstOrThrow({ where: { billId: toDbId(r.bill.id) } });
    expect(inv).toMatchObject({ status: 'VOIDED', voidReason: 'Reapertura de la cuenta' });
  });

  it('refacturar con otro NIT anula la original y certifica una nueva con folio-2', async () => {
    const r = (await payWithInvoice({ receiverId: 'CF' })).json();
    const res = await post(`/api/fel/invoices/${r.invoice.id}/reissue`, {
      receiverId: nit('1111111'),
      receiverName: 'Empresa S.A.',
    });
    expect(res.json()).toMatchObject({ status: 'CERTIFIED' });
    const list = (await get('/api/fel/invoices')).json();
    expect(list.map((i: { status: string }) => i.status).sort()).toEqual(['CERTIFIED', 'VOIDED']);
    expect(list.find((i: { status: string }) => i.status === 'CERTIFIED').internalRef).toBe(
      `${r.bill.folio}-2`,
    );
  });

  it('nota de crédito por un ítem y no deja acreditar de más', async () => {
    const r = (await payWithInvoice({ receiverId: nit('7654321') }, { quantity: 3 })).json();
    const itemId = r.items[0].id;
    const nc = await post(`/api/fel/invoices/${r.invoice.id}/credit-note`, {
      reason: 'Un café frío',
      items: [{ orderItemId: itemId, quantity: 1 }],
    });
    expect(nc.json()).toMatchObject({ status: 'CERTIFIED' });
    const row = (await get('/api/fel/invoices'))
      .json()
      .find((i: { id: string }) => i.id === r.invoice.id);
    expect(row).toMatchObject({ creditable: '24.00', canCredit: true });
    const tooMuch = await post(`/api/fel/invoices/${r.invoice.id}/credit-note`, {
      reason: 'Otro',
      items: [{ orderItemId: itemId, quantity: 3 }],
    });
    expect(tooMuch.json().error.message).toMatch(/quedan 2/);
  });

  it('bolsón agotado: se cobra igual y la factura queda "Sin facturas disponibles"', async () => {
    await prisma.license.updateMany({ data: { limits: { felInvoicesPerYear: 1 } } });
    expect((await payWithInvoice({ receiverId: 'CF' })).json().invoice.status).toBe('CERTIFIED');
    const r = (await payWithInvoice({ receiverId: 'CF' })).json();
    expect(r.bill.status).toBe('PAGADA');
    expect(r.invoice).toMatchObject({ status: 'FAILED' });
    expect(r.invoice.error).toMatch(/Sin facturas disponibles/);
    expect((await get('/api/fel/status')).json().quota).toMatchObject({ total: 1, used: 1 });
  });

  it('PDF con la firma correcta; sin ella, 404', async () => {
    const r = (await payWithInvoice({ receiverId: nit('7654321'), receiverName: 'Ana' })).json();
    const ok = await app.inject({ method: 'GET', url: r.invoice.pdfUrl });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('application/pdf');
    expect(ok.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const forged = r.invoice.pdfUrl.replace(/k=.+$/, 'k=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    expect((await app.inject({ method: 'GET', url: forged })).statusCode).toBe(404);
  });

  it('busca el NIT y avisa si el dígito verificador está mal', async () => {
    const ok = (await get(`/api/fel/tax-id/NIT/${nit('7654321')}`)).json();
    expect(ok).toMatchObject({ valid: true, found: true });
    expect((await get('/api/fel/tax-id/NIT/1234567-1')).json()).toMatchObject({
      valid: false,
      message: 'El NIT no es válido',
    });
    expect((await get('/api/fel/tax-id/CUI/123')).json().message).toBe('El CUI tiene 13 dígitos');
  });
});
