// Administración › Facturas (Docs/22 §5.5): lista, refacturar, notas de crédito, contingencias y PDF.
import type {
  ContingencyPeriod,
  CreditNoteRequest,
  InvoiceRow as InvoiceRowDto,
} from '@mise/shared/contracts/fel';
import { themeById } from '@mise/shared/domain/theme';
import { AppError } from '../../core/errors.js';
import { newDbId, toApiId, toDbId } from '../../core/ids.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { isSmallTaxpayerType } from './lib/config.js';
import { parseDte, type DteModel } from './lib/dte-xml.js';
import { renderInvoicePdf } from './lib/invoice-pdf.js';
import {
  activeInvoice,
  felIssuer,
  parseReceiver,
  toReceiptInvoice,
  voidInvoice,
  type FelRuntime,
  type InvoiceRow,
} from './fel.service.js';

const D = Prisma.Decimal;
const GT_OFFSET_MS = 6 * 3600 * 1000;

/** Día local de Guatemala (YYYY-MM-DD) → instante UTC de su inicio. */
const gtDayStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + GT_OFFSET_MS);

async function creditedTotal(db: PrismaClient, parentId: string) {
  const notes = await db.invoice.findMany({
    where: { parentInvoiceId: parentId, status: { in: ['PENDING', 'CERTIFIED'] } },
  });
  return notes.reduce((t, n) => t.plus(n.total), new D(0));
}

export async function listInvoices(
  prisma: PrismaClient,
  rt: FelRuntime,
  q: { from?: string | undefined; to?: string | undefined; status?: string | undefined },
): Promise<InvoiceRowDto[]> {
  const rows = await prisma.invoice.findMany({
    where: {
      ...(q.status ? { status: q.status } : {}),
      issuedAt: {
        ...(q.from ? { gte: gtDayStart(q.from) } : {}),
        ...(q.to ? { lt: new Date(gtDayStart(q.to).getTime() + 86_400_000) } : {}),
      },
    },
    orderBy: { issuedAt: 'desc' },
    take: 500,
  });
  const bills = await prisma.bill.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.billId))] } },
    select: { id: true, name: true, folio: true },
  });
  const branches = await prisma.branch.findMany({ select: { id: true, name: true } });
  const billOf = new Map(bills.map((b) => [b.id, b]));
  const branchOf = new Map(branches.map((b) => [b.id, b.name]));
  const small = isSmallTaxpayerType(rt.cfg.docType);
  const out: InvoiceRowDto[] = [];
  for (const r of rows) {
    const creditable =
      r.docType !== 'NCRE' && r.status === 'CERTIFIED'
        ? r.total.minus(await creditedTotal(prisma, r.id))
        : new D(0);
    out.push({
      ...toReceiptInvoice(rt, r),
      billId: toApiId(r.billId),
      billName: billOf.get(r.billId)?.name ?? '',
      folio: billOf.get(r.billId)?.folio ?? null,
      branchName: branchOf.get(r.branchId) ?? '',
      parentInvoiceId: r.parentInvoiceId ? toApiId(r.parentInvoiceId) : null,
      reason: r.reason,
      attempts: r.attempts,
      voidedAt: r.voidedAt?.toISOString() ?? null,
      voidReason: r.voidReason,
      voidError: r.voidError,
      canCredit: !small && creditable.gt(0),
      creditable: creditable.toFixed(2),
      items: ((r.lines ?? []) as { orderItemId?: string; description: string; qty?: number }[])
        .filter((l) => r.docType !== 'NCRE' && l.orderItemId)
        .map((l) => ({
          orderItemId: toApiId(l.orderItemId!),
          description: l.description,
          quantity: l.qty ?? 1,
        })),
    });
  }
  return out;
}

async function invoiceOr404(prisma: PrismaClient, id: string) {
  const inv = await prisma.invoice.findUnique({ where: { id: toDbId(id) } });
  if (!inv) throw new AppError('NOT_FOUND', 'La factura no existe');
  return inv;
}

/** Refacturar (RF-285): anula la vigente y crea otra para el nuevo receptor. */
export async function reissueInvoice(
  prisma: PrismaClient,
  rt: FelRuntime,
  id: string,
  input: { receiverId: string; receiverName?: string | undefined; reason?: string | undefined },
  userId: string,
): Promise<string> {
  const inv = await invoiceOr404(prisma, id);
  if (inv.docType === 'NCRE')
    throw new AppError('VALIDATION_ERROR', 'Una nota de crédito no se refactura');
  if (inv.status === 'VOIDED') throw new AppError('VALIDATION_ERROR', 'La factura ya está anulada');
  const receiver = parseReceiver(rt, input, inv.total);
  const voided = await voidInvoice(
    prisma,
    rt,
    inv.id,
    input.reason || `Se refactura a ${receiver.id}`,
  );
  if (!voided.ok)
    throw new AppError('VALIDATION_ERROR', `No se pudo anular la factura: ${voided.error ?? ''}`);
  const bill = await prisma.bill.findUniqueOrThrow({ where: { id: inv.billId } });
  const count = await prisma.invoice.count({
    where: { internalRef: { startsWith: bill.folio ?? inv.internalRef } },
  });
  const newId = newDbId();
  await prisma.invoice.create({
    data: {
      id: newId,
      billId: inv.billId,
      branchId: inv.branchId,
      docType: rt.cfg.docType,
      internalRef: `${bill.folio ?? inv.internalRef}-${count + 1}`,
      receiverKind: receiver.kind,
      receiverId: receiver.id,
      receiverName: receiver.name,
      total: inv.total,
      issuedAt: new Date(),
      environment: rt.provider?.environment ?? 'mock',
      createdBy: userId,
    },
  });
  await prisma.bill.update({
    where: { id: inv.billId },
    data: { customerNit: receiver.id, customerTaxName: receiver.name },
  });
  return newId;
}

/** Nota de crédito (RF-286): por ítems de la factura o por un monto. */
export async function createCreditNote(
  prisma: PrismaClient,
  rt: FelRuntime,
  id: string,
  input: CreditNoteRequest,
  userId: string,
): Promise<string> {
  const parent = await invoiceOr404(prisma, id);
  if (isSmallTaxpayerType(rt.cfg.docType))
    throw new AppError(
      'VALIDATION_ERROR',
      'El pequeño contribuyente no emite notas de crédito: anula la factura y emite otra',
    );
  if (parent.docType === 'NCRE' || parent.status !== 'CERTIFIED')
    throw new AppError('VALIDATION_ERROR', 'Solo se acredita una factura certificada');
  const available = parent.total.minus(await creditedTotal(prisma, parent.id));

  type Sent = {
    orderItemId?: string;
    description: string;
    qty: number;
    unitPrice: number;
    discount: number;
  };
  const sent = (parent.lines as Sent[]) ?? [];
  const lines: { orderItemId?: string; description: string; quantity: number; amount: number }[] =
    [];
  if (input.items?.length) {
    const prior = await prisma.invoice.findMany({
      where: { parentInvoiceId: parent.id, status: { in: ['PENDING', 'CERTIFIED'] } },
    });
    const creditedQty = new Map<string, number>();
    const creditedAmt = new Map<string, number>();
    for (const n of prior)
      for (const l of n.lines as { orderItemId?: string; quantity: number; amount: number }[])
        if (l.orderItemId) {
          creditedQty.set(l.orderItemId, (creditedQty.get(l.orderItemId) ?? 0) + l.quantity);
          creditedAmt.set(l.orderItemId, (creditedAmt.get(l.orderItemId) ?? 0) + l.amount);
        }
    for (const it of input.items) {
      const dbId = toDbId(it.orderItemId);
      const line = sent.find((l) => l.orderItemId === dbId);
      if (!line) throw new AppError('VALIDATION_ERROR', 'Ese producto no está en la factura');
      const left = line.qty - (creditedQty.get(dbId) ?? 0);
      if (it.quantity > left)
        throw new AppError(
          'VALIDATION_ERROR',
          `De ${line.description} quedan ${left} por acreditar`,
        );
      const net = line.qty * line.unitPrice - line.discount;
      // Las últimas unidades se llevan el remanente exacto (sin centavos sueltos)
      const amount =
        it.quantity === left
          ? Math.round((net - (creditedAmt.get(dbId) ?? 0)) * 100) / 100
          : Math.round((net / line.qty) * it.quantity * 100) / 100;
      lines.push({
        orderItemId: dbId,
        description: line.description,
        quantity: it.quantity,
        amount,
      });
    }
  } else if (input.amount) {
    lines.push({
      description: `Ajuste: ${input.reason}`.slice(0, 200),
      quantity: 1,
      amount: Number(input.amount),
    });
  } else throw new AppError('VALIDATION_ERROR', 'Elige productos o escribe un monto');

  const total = new D(lines.reduce((t, l) => t + l.amount, 0)).toDecimalPlaces(2);
  if (total.lte(0)) throw new AppError('VALIDATION_ERROR', 'El monto tiene que ser mayor que cero');
  if (total.gt(available))
    throw new AppError('VALIDATION_ERROR', `Solo quedan Q${available.toFixed(2)} por acreditar`);
  const number = (await prisma.invoice.count({ where: { docType: 'NCRE' } })) + 1;
  const newId = newDbId();
  await prisma.invoice.create({
    data: {
      id: newId,
      billId: parent.billId,
      branchId: parent.branchId,
      docType: 'NCRE',
      parentInvoiceId: parent.id,
      internalRef: `NC-${number}`,
      receiverKind: parent.receiverKind,
      receiverId: parent.receiverId,
      receiverName: parent.receiverName,
      total,
      lines,
      reason: input.reason,
      issuedAt: new Date(),
      environment: rt.provider?.environment ?? 'mock',
      createdBy: userId,
    },
  });
  return newId;
}

// ─── Contingencias (RF-289): periodos para el aviso a la SAT ─────────────────

const GAP_MS = 3 * 3600 * 1000;

export async function contingencyPeriods(prisma: PrismaClient): Promise<ContingencyPeriod[]> {
  const docs = await prisma.invoice.findMany({
    where: { accessNumber: { not: null } },
    orderBy: [{ branchId: 'asc' }, { issuedAt: 'asc' }],
    take: 2000,
  });
  const branches = new Map(
    (await prisma.branch.findMany({ select: { id: true, name: true } })).map((b) => [b.id, b.name]),
  );
  const periods: ContingencyPeriod[] = [];
  let cur: (ContingencyPeriod & { last: number; branchId: string }) | null = null;
  for (const d of docs) {
    const at = d.issuedAt.getTime();
    if (!cur || cur.branchId !== d.branchId || at - cur.last > GAP_MS) {
      if (cur) periods.push(strip(cur));
      cur = {
        key: `${toApiId(d.branchId)}:${d.issuedAt.toISOString()}`,
        branchId: d.branchId,
        branchName: branches.get(d.branchId) ?? '',
        issuerNit: d.issuerNit,
        establishmentCode: d.establishmentCode,
        from: d.issuedAt.toISOString(),
        to: d.issuedAt.toISOString(),
        count: 0,
        certified: 0,
        pending: 0,
        reason: d.contingencyReason ?? 'Sin conexión con el certificador',
        notifiedAt: d.contingencyNotifiedAt?.toISOString() ?? null,
        invoiceIds: [],
        last: at,
      };
    }
    cur.to = d.issuedAt.toISOString();
    cur.last = at;
    cur.count++;
    if (d.status === 'CERTIFIED') cur.certified++;
    if (d.status === 'PENDING') cur.pending++;
    if (!d.contingencyNotifiedAt) cur.notifiedAt = null;
    cur.invoiceIds.push(toApiId(d.id));
  }
  if (cur) periods.push(strip(cur));
  return periods.reverse();
}

function strip(p: ContingencyPeriod & { last: number; branchId: string }): ContingencyPeriod {
  const { last: _last, branchId: _branch, ...rest } = p;
  return rest;
}

// ─── PDF (RF-288) ────────────────────────────────────────────────────────────

/** Modelo del PDF con los datos propios (simulador, o certificador sin XML). */
async function modelFromRow(
  prisma: PrismaClient,
  rt: FelRuntime,
  inv: InvoiceRow,
): Promise<DteModel> {
  const me = await felIssuer(rt, prisma);
  const parent = inv.parentInvoiceId
    ? await prisma.invoice.findUnique({ where: { id: inv.parentInvoiceId } })
    : null;
  const sent = (inv.lines ?? []) as {
    description: string;
    qty?: number;
    quantity?: number;
    unitPrice?: number;
    discount?: number;
    amount?: number;
  }[];
  const items = sent.map((l, i) => {
    const qty = l.qty ?? l.quantity ?? 1;
    const unitPrice = l.unitPrice ?? (l.amount ?? 0) / qty;
    const discount = l.discount ?? 0;
    const total = Math.round((qty * unitPrice - discount) * 100) / 100;
    const taxable = Math.round((total / 1.12) * 1e6) / 1e6;
    return {
      line: i + 1,
      kind: 'B' as const,
      qty,
      unit: 'UNI',
      description: l.description,
      unitPrice,
      price: qty * unitPrice,
      discount,
      taxes: isSmallTaxpayerType(rt.cfg.docType)
        ? []
        : [{ name: 'IVA', taxable, amount: total - taxable }],
      total,
    };
  });
  return {
    type: inv.docType,
    issuedAt: inv.issuedAt.toISOString(),
    currency: 'GTQ',
    accessNumber: inv.accessNumber,
    emisor: {
      nit: me.nit,
      name: me.name,
      commercialName: me.name,
      establishment: inv.establishmentCode,
      afiliacionIva: rt.cfg.digifact.afiliacion,
      email: '',
      address: null,
    },
    receptor: {
      id: inv.receiverId,
      name: inv.receiverName,
      specialType: null,
      email: '',
      address: null,
    },
    phrases: rt.cfg.digifact.frases.map(([tipo, escenario]) => ({ tipo, escenario })),
    items,
    totals: {
      taxes: isSmallTaxpayerType(rt.cfg.docType)
        ? []
        : [{ name: 'IVA', amount: inv.taxTotal.toNumber() }],
      grandTotal: inv.total.toNumber(),
    },
    certification: inv.uuid
      ? {
          certifierNit: inv.environment === 'mock' ? '0000000' : '77454820',
          certifierName:
            inv.environment === 'mock'
              ? 'SIMULADOR (sin validez fiscal)'
              : 'DIGIFACT SERVICIOS, SOCIEDAD ANONIMA',
          uuid: inv.uuid,
          serie: inv.serie ?? '',
          numero: inv.number ?? '',
          certifiedAt: inv.certifiedAt?.toISOString() ?? '',
        }
      : null,
    reference: parent?.uuid
      ? {
          uuid: parent.uuid,
          serie: parent.serie ?? '',
          numero: parent.number ?? '',
          date: parent.issuedAt.toISOString().slice(0, 10),
          reason: inv.reason ?? '',
        }
      : null,
    adenda: { REFERENCIA_INTERNA: inv.internalRef },
  };
}

export async function invoicePdf(
  prisma: PrismaClient,
  rt: FelRuntime,
  uuid: string,
  original: boolean,
): Promise<Buffer> {
  const inv = await prisma.invoice.findUnique({ where: { uuid: uuid.toUpperCase() } });
  if (!inv) throw new AppError('NOT_FOUND', 'La factura no existe');
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: inv.branchId } });
  const ctx = {
    entityId: inv.establishmentCode || rt.cfg.digifact.establishment,
    establishment: {
      code: inv.establishmentCode,
      name: branch.name,
      address: branch.address,
      city: 'Guatemala',
    },
  };
  if (original && rt.provider?.pdf) {
    const pdf = await rt.provider.pdf(inv.uuid!, ctx);
    if (pdf) return pdf;
  }
  let xml = (await prisma.invoiceXml.findUnique({ where: { uuid: inv.uuid! } }))?.xml ?? null;
  if (!xml && rt.provider?.xml) {
    xml = await rt.provider.xml(inv.uuid!, ctx).catch(() => null);
    if (xml)
      await prisma.invoiceXml.create({ data: { uuid: inv.uuid!, xml } }).catch(() => undefined);
  }
  const model = xml ? parseDte(xml) : await modelFromRow(prisma, rt, inv);
  const settings = await prisma.clientSettings.findFirst();
  const media = settings?.logoMediaId
    ? await prisma.media.findUnique({ where: { id: settings.logoMediaId } })
    : null;
  const color = settings?.colorPrimaryOverride ?? themeById(settings?.themeId ?? '').primary;
  return renderInvoicePdf(
    model,
    {
      logo: media
        ? `data:${media.mime};base64,${Buffer.from(media.bytes).toString('base64')}`
        : null,
      companyName: settings?.tradeName ?? null,
      tagline: null,
      website: null,
      phone: branch.phone || null,
      email: null,
      color,
      footer: null,
    },
    { test: inv.environment !== 'production', voided: inv.status === 'VOIDED' },
  );
}

export { activeInvoice };
