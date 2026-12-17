// Facturación FEL (Docs/22): crea, certifica, anula y reintenta las facturas de las cuentas.
// La biblioteca de lib/ es la de DENGO-POS (decisión F-1); aquí va lo propio de Mise (cuentas,
// bolsón anual, contingencia del dispositivo). Reglas de seguridad, igual que DENGO-POS:
//  - una factura se "toma" con un update condicional antes de mandarla, así dos envíos (caja y
//    reintento en segundo plano) no la mandan los dos;
//  - solo se reintenta sola si la petición no llegó al certificador; con tiempo agotado queda
//    FAILED con el aviso de revisar en Digifact (podría duplicarse).
import type { ReceiptInvoice } from '@mise/shared/contracts/fel';
import { AppError } from '../../core/errors.js';
import { newDbId, toApiId } from '../../core/ids.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { planLimit, readPlan } from '../config/index.js';
import { buildDteForSale, DteBuildError, type BuildSaleInput } from './lib/build.js';
import { felConfig, isSmallTaxpayerType, type FelConfig } from './lib/config.js';
import { felDocPdfPath } from './lib/doc-link.js';
import { isValidGtNit, looksLikeRealNit, normalizeNit } from './lib/nit.js';
import { digifactProvider } from './lib/providers/digifact.js';
import { mockProvider } from './lib/providers/mock.js';
import {
  certifiedQrUrl,
  contingencyDeadline,
  contingencyQrUrl,
  DTE_TYPE_NAMES,
  generateAccessNumber,
  gtCalendarDaysBetween,
  phraseText,
  SAT_MAX_EMISSION_AGE_DAYS,
} from './lib/sat-rules.js';
import type { CertifyResult, DteLine, FelContext, FelProvider } from './lib/types.js';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
const D = Prisma.Decimal;
const FOUR_DAYS = 4 * 24 * 3600 * 1000;
const DIGIFACT = { name: 'DIGIFACT SERVICIOS, SOCIEDAD ANONIMA', nit: '77454820' };
const errText = (errors: string[]) => errors.join(' · ').slice(0, 500);
const gtDate = (d: Date) => d.toLocaleDateString('es-GT', { timeZone: 'America/Guatemala' });

export type InvoiceRow = Prisma.InvoiceGetPayload<object>;
export type CertifyOutcome = {
  status: 'CERTIFIED' | 'PENDING' | 'FAILED' | 'SKIPPED';
  error?: string;
};

// ─── Configuración ───────────────────────────────────────────────────────────

export interface FelRuntime {
  cfg: FelConfig;
  provider: FelProvider | null;
}

/** Proveedor según FEL_PROVIDER: digifact, mock (simulador) o ninguno. */
export function felRuntime(env: NodeJS.ProcessEnv = process.env): FelRuntime {
  const cfg = felConfig(env);
  const provider =
    cfg.provider === 'digifact'
      ? digifactProvider(cfg)
      : cfg.provider === 'mock'
        ? mockProvider()
        : null;
  return { cfg, provider };
}

/** Emisor: NIT del .env y razón social (DIGIFACT_SELLER_NAME, la consulta por NIT o el nombre comercial). */
const sellerNames = new Map<string, string>();
async function issuer(rt: FelRuntime, db: Db) {
  const nit = rt.cfg.digifact.nit || (rt.cfg.provider === 'mock' ? '12345678' : '');
  let name = rt.cfg.digifact.sellerName ?? sellerNames.get(nit) ?? '';
  if (!name && rt.provider && rt.cfg.provider === 'digifact' && nit) {
    const found = await rt.provider
      .lookupTaxId('NIT', nit, { entityId: rt.cfg.digifact.establishment })
      .catch(() => null);
    if (found?.name) sellerNames.set(nit, (name = found.name));
  }
  if (!name) name = (await db.clientSettings.findFirst())?.tradeName ?? '';
  return { nit, name };
}

function phrases(rt: FelRuntime) {
  return rt.cfg.digifact.frases.map(([t, e]) => phraseText(t, e));
}

function contextFor(
  rt: FelRuntime,
  branch: { name: string; address: string; felEstablishmentCode: number | null },
): FelContext {
  const code = branch.felEstablishmentCode?.toString() ?? rt.cfg.digifact.establishment;
  return {
    entityId: code,
    establishment: { code, name: branch.name, address: branch.address, city: 'Guatemala' },
  };
}

// ─── Bolsón anual (Docs/21 §9, decisión F-9) ─────────────────────────────────

function lastAnniversary(start: Date | null, today: Date): Date {
  if (!start) return new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  let year = today.getUTCFullYear();
  const at = (y: number) => new Date(Date.UTC(y, start.getUTCMonth(), start.getUTCDate()));
  if (at(year) > today) year--;
  return at(Math.max(year, start.getUTCFullYear()));
}

export async function felQuota(db: Db, today = new Date()) {
  const [{ limits }, license] = await Promise.all([
    readPlan(db),
    db.license.findFirst({ select: { felYearStart: true } }),
  ]);
  const total = planLimit(limits, 'felInvoicesPerYear');
  const start = lastAnniversary(license?.felYearStart ?? null, today);
  const end = new Date(
    Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()),
  );
  const used = await db.invoice.count({
    where: { uuid: { not: null }, certifiedAt: { gte: start, lt: end } },
  });
  return {
    total,
    used,
    periodStart: start.toISOString().slice(0, 10),
    periodEnd: new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10),
  };
}

// ─── Receptor ────────────────────────────────────────────────────────────────

export interface Receiver {
  kind: 'NIT' | 'CUI' | 'CF';
  id: string;
  name: string;
}

/** NIT (módulo 11), CUI (13 dígitos) o CF. Lanza VALIDATION_ERROR con un mensaje para quien cobra. */
export function parseReceiver(
  rt: FelRuntime,
  raw: { receiverId: string; receiverName?: string | undefined },
  total: Prisma.Decimal,
): Receiver {
  const id = normalizeNit(raw.receiverId);
  const name = raw.receiverName?.trim() ?? '';
  if (!looksLikeRealNit(id)) {
    if (total.gte(rt.cfg.cfMaxTotal))
      throw new AppError(
        'VALIDATION_ERROR',
        `Desde Q${rt.cfg.cfMaxTotal.toFixed(2)} la SAT pide NIT o CUI del cliente`,
      );
    return { kind: 'CF', id: 'CF', name: name || 'Consumidor Final' };
  }
  if (/^\d{13}$/.test(id)) return { kind: 'CUI', id, name: name || 'Cliente' };
  if (!isValidGtNit(id)) throw new AppError('VALIDATION_ERROR', 'El NIT no es válido');
  return { kind: 'NIT', id, name: name || 'Cliente' };
}

// ─── Crear la factura de una cuenta (dentro del cobro) ───────────────────────

/** Folio interno de la factura: el del recibo; al refacturar, folio-2, folio-3… */
async function nextInternalRef(db: Db, folio: string) {
  const count = await db.invoice.count({ where: { internalRef: { startsWith: folio } } });
  return count === 0 ? folio : `${folio}-${count + 1}`;
}

/**
 * Crea la factura PENDING de una cuenta recién pagada. La certificación va después del commit
 * (certifyInvoice). Con `contingency` (el dispositivo cobró sin internet) se guarda su número de
 * acceso y la fecha que imprimió.
 */
export async function createBillInvoice(
  tx: Tx,
  rt: FelRuntime,
  input: {
    billId: string;
    branchId: string;
    folio: string;
    receiver: Receiver | null;
    receiverError?: string;
    email?: string | undefined;
    total: Prisma.Decimal;
    issuedAt: Date;
    accessNumber?: string | undefined;
    userId: string;
  },
) {
  const accessTaken =
    input.accessNumber &&
    (await tx.invoice.findUnique({ where: { accessNumber: input.accessNumber } }));
  const id = newDbId();
  await tx.invoice.create({
    data: {
      id,
      billId: input.billId,
      branchId: input.branchId,
      docType: rt.cfg.docType,
      internalRef: await nextInternalRef(tx, input.folio),
      receiverKind: input.receiver?.kind ?? 'CF',
      receiverId: input.receiver?.id ?? 'CF',
      receiverName: input.receiver?.name ?? 'Consumidor Final',
      receiverEmail: input.email ?? null,
      total: input.total,
      issuedAt: input.issuedAt,
      // Si el número del dispositivo ya lo tiene otra factura (casi imposible), se asigna otro al certificar
      accessNumber: accessTaken ? null : (input.accessNumber ?? null),
      contingencyReason: input.accessNumber ? 'Cobro sin internet en el dispositivo' : null,
      status: input.receiverError ? 'FAILED' : 'PENDING',
      error: input.receiverError ?? null,
      environment: rt.provider?.environment ?? 'mock',
      createdBy: input.userId,
    },
  });
  return id;
}

// ─── Armado del DTE ──────────────────────────────────────────────────────────

/** Ítems de la cuenta como venta de DENGO-POS (build.ts): sin propina (decisión F-3). */
async function billAsSale(
  db: Db,
  inv: InvoiceRow,
): Promise<{ sale: BuildSaleInput; itemIds: string[] }> {
  const bill = await db.bill.findUniqueOrThrow({ where: { id: inv.billId } });
  const items = await db.orderItem.findMany({
    where: { billId: inv.billId, status: { not: 'CANCELADO' } },
    include: { modifiers: { orderBy: { id: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const discounts = await db.appliedDiscount.findMany({
    where: { OR: [{ billId: inv.billId }, { orderItemId: { in: items.map((i) => i.id) } }] },
  });
  const itemDiscount = new Map<string, Prisma.Decimal>();
  let header = new D(0);
  for (const d of discounts) {
    if (d.orderItemId)
      itemDiscount.set(d.orderItemId, (itemDiscount.get(d.orderItemId) ?? new D(0)).plus(d.amount));
    else header = header.plus(d.amount);
  }
  const branch = await db.branch.findUniqueOrThrow({ where: { id: inv.branchId } });
  const sale: BuildSaleInput = {
    id: inv.billId,
    invoiceNumber: bill.folio ?? inv.internalRef,
    invoiceSeries: null,
    invoiceSeqNumber: null,
    createdAt: inv.issuedAt,
    total: bill.subtotal.minus(bill.discountTotal),
    discount: header,
    buyerNit: inv.receiverKind === 'CF' ? null : inv.receiverId,
    buyerName: inv.receiverName,
    branch: { name: branch.name },
    items: items.map((i) => ({
      quantity: i.quantity.toNumber(),
      unitPrice: i.lineTotal.dividedBy(i.quantity).toNumber(),
      total: i.lineTotal.minus(itemDiscount.get(i.id) ?? 0).toNumber(),
      customName: [i.productNameSnapshot, ...i.modifiers.map((m) => m.nameSnapshot)].join(', '),
    })),
  };
  return { sale, itemIds: items.map((i) => i.id) };
}

/** Nota de crédito: sus líneas ya guardadas (lo acreditado de cada ítem). */
function creditAsSale(inv: InvoiceRow, branchName: string): BuildSaleInput {
  const lines = inv.lines as { description: string; quantity: number; amount: number }[];
  return {
    id: inv.id,
    invoiceNumber: inv.internalRef,
    invoiceSeries: null,
    invoiceSeqNumber: null,
    createdAt: inv.issuedAt,
    total: inv.total.toNumber(),
    discount: 0,
    buyerNit: inv.receiverKind === 'CF' ? null : inv.receiverId,
    buyerName: inv.receiverName,
    branch: { name: branchName },
    items: lines.map((l) => ({
      quantity: l.quantity,
      unitPrice:
        Number.isInteger(l.quantity) && l.quantity > 0
          ? Math.ceil((l.amount / l.quantity) * 100) / 100
          : l.amount,
      total: l.amount,
      customName: l.description,
    })),
  };
}

// ─── Certificar ──────────────────────────────────────────────────────────────

async function saveXml(db: Db, uuid: string | undefined, xml: string | undefined | null) {
  if (!uuid || !xml) return;
  const id = uuid.toUpperCase();
  await db.invoiceXml
    .upsert({ where: { uuid: id }, create: { uuid: id, xml }, update: { xml } })
    .catch(() => undefined);
}

async function assignAccessNumber(db: Db, id: string, reason: string): Promise<string | null> {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await db.invoice.updateMany({
        where: { id, accessNumber: null },
        data: { accessNumber: generateAccessNumber(), contingencyReason: reason.slice(0, 300) },
      });
      const cur = await db.invoice.findUnique({ where: { id }, select: { accessNumber: true } });
      if (r.count === 1 || cur?.accessNumber) return cur?.accessNumber ?? null;
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
  return null;
}

/**
 * Manda la factura al certificador. Nunca lanza: la venta ya ocurrió y un problema de FEL solo
 * cambia el estado y el error de la factura.
 */
export async function certifyInvoice(
  prisma: PrismaClient,
  rt: FelRuntime,
  invoiceId: string,
  opts: { manual?: boolean; onCertified?: () => void } = {},
): Promise<CertifyOutcome> {
  if (!rt.provider) {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { error: 'La facturación no está configurada (FEL_PROVIDER). Contacta a DENGO.' },
    });
    return { status: 'SKIPPED', error: 'FEL_PROVIDER no está configurado' };
  }
  const provider = rt.provider;
  const staleBefore = new Date(Date.now() - 90_000);
  const claimed = await prisma.invoice.updateMany({
    where: {
      id: invoiceId,
      OR: [
        ...(opts.manual ? [{ status: 'FAILED' }] : []),
        {
          status: 'PENDING',
          OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: staleBefore } }],
        },
      ],
    },
    data: { lastAttemptAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0)
    return { status: 'SKIPPED', error: 'La factura ya está certificada o en proceso' };
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  const fail = async (error: string, status: 'FAILED' | 'PENDING' = 'FAILED') => {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { status, error: error.slice(0, 500) },
    });
    return { status, error } as CertifyOutcome;
  };

  // Bolsón anual: sin facturas disponibles no se manda (RF-287)
  const quota = await felQuota(prisma);
  if (quota.total !== null && quota.used >= quota.total)
    return fail(
      `Sin facturas disponibles: ya se usaron las ${quota.total} del año (hasta el ${quota.periodEnd}). Pide más a DENGO y reintenta.`,
    );

  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: inv.branchId } });
  const ctx = contextFor(rt, branch);
  const me = await issuer(rt, prisma);
  const isCredit = inv.docType === 'NCRE';

  // Un documento en contingencia conserva la fecha impresa; una factura generada días después
  // se emite hoy (la SAT rechaza fechas de emisión de más de 5 días)
  const contingency = !!inv.accessNumber;
  const issuedAt =
    contingency || isCredit || Date.now() - inv.issuedAt.getTime() <= FOUR_DAYS
      ? inv.issuedAt
      : new Date();
  if (contingency && gtCalendarDaysBetween(issuedAt, new Date()) > SAT_MAX_EMISSION_AGE_DAYS)
    return fail(
      `Venció el plazo de la SAT: un documento en contingencia se certifica a más tardar ${SAT_MAX_EMISSION_AGE_DAYS} días después de emitido (emitido el ${gtDate(issuedAt)}). Consulta con el contador: lo usual es anular la cuenta y emitir una factura nueva.`,
    );

  let parent: InvoiceRow | null = null;
  if (isCredit) {
    parent = inv.parentInvoiceId
      ? await prisma.invoice.findUnique({ where: { id: inv.parentInvoiceId } })
      : null;
    if (!parent?.uuid) return fail('La factura original no tiene documento certificado');
    if (isSmallTaxpayerType(rt.cfg.docType))
      return fail(
        'El pequeño contribuyente no puede emitir notas de crédito (regla de la SAT). Para devolver el dinero, anula la factura y emite una nueva si hace falta.',
      );
  }

  let doc;
  let itemIds: string[] = [];
  try {
    let sale: BuildSaleInput;
    if (isCredit) sale = creditAsSale(inv, branch.name);
    else ({ sale, itemIds } = await billAsSale(prisma, inv));
    // El receptor ya se validó al cobrar; CF siempre se permite aquí (decisión F-7)
    doc = buildDteForSale(
      sale,
      { ...rt.cfg, allowCf: true },
      {
        issuedAt,
        ...(isCredit
          ? {
              type: 'NCRE' as const,
              parentUuid: parent!.uuid!,
              memo: (inv.reason ?? '').slice(0, 250),
            }
          : {}),
      },
    );
    doc.externalId = inv.internalRef;
    if (inv.accessNumber && provider.supportsContingency) doc.accessNumber = inv.accessNumber;
  } catch (err) {
    return fail(
      err instanceof DteBuildError
        ? err.message
        : `No se pudo armar la factura: ${(err as Error).message ?? String(err)}`,
    );
  }

  const res: CertifyResult = await provider.certify(doc, ctx);
  const sent = {
    docType: doc.type,
    // En la factura cada línea guarda su ítem para acreditarlo después (nota de crédito)
    lines: (isCredit
      ? inv.lines
      : doc.lines.map((l, k) => ({ ...l, orderItemId: itemIds[k] }))) as Prisma.InputJsonValue,
    taxTotal: new D(doc.totalTax),
    issuedAt,
    issuerNit: me.nit,
    issuerName: me.name,
    establishmentCode: ctx.entityId,
    environment: provider.environment,
  };
  if (res.ok) {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        ...sent,
        status: 'CERTIFIED',
        uuid: res.uuid?.toUpperCase() ?? null,
        serie: res.serie ?? null,
        number: res.number ?? null,
        certifiedAt: res.certifiedAt ?? new Date(),
        error: null,
      },
    });
    await saveXml(prisma, res.uuid, res.xml);
    opts.onCertified?.();
    return { status: 'CERTIFIED' };
  }
  const timedOut = !res.retryable && /no respondió/.test(res.errors.join(' '));
  // Sin respuesta del certificador: el cliente se lleva un "Documento en contingencia" (SAT 4.1)
  let accessNumber = inv.accessNumber;
  if (
    (res.retryable || timedOut) &&
    !accessNumber &&
    provider.supportsContingency &&
    !opts.manual &&
    !isCredit
  )
    accessNumber = await assignAccessNumber(
      prisma,
      invoiceId,
      `Sin respuesta del certificador: ${errText(res.errors)}`,
    );
  const status =
    res.retryable && (accessNumber || inv.attempts < rt.cfg.maxAttempts) ? 'PENDING' : 'FAILED';
  const note = timedOut
    ? ' — Revisa en Digifact si se certificó antes de reintentar (podría duplicarse).'
    : accessNumber && status === 'PENDING'
      ? ` — En contingencia (No. de acceso ${accessNumber}); se reintenta sola hasta el ${gtDate(contingencyDeadline(issuedAt))}.`
      : '';
  await prisma.invoice.update({
    where: { id: invoiceId },
    data: { ...sent, status, error: (errText(res.errors) + note).slice(0, 500) },
  });
  return { status, error: errText(res.errors) + note };
}

// ─── Anular ──────────────────────────────────────────────────────────────────

/**
 * Anula una factura. Certificada: en el certificador (la SAT permite hasta el fin del mes
 * siguiente). Pendiente o fallida: solo se marca, nunca se mandará.
 */
export async function voidInvoice(
  prisma: PrismaClient,
  rt: FelRuntime,
  invoiceId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!inv || inv.status === 'VOIDED') return { ok: true };
  if (inv.status !== 'CERTIFIED' || !inv.uuid) {
    // Una pendiente se toma igual que al certificar, para que el reintento no la mande después
    const r = await prisma.invoice.updateMany({
      where: { id: invoiceId, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'VOIDED', voidedAt: new Date(), voidReason: reason, voidError: null },
    });
    return r.count === 1
      ? { ok: true }
      : { ok: false, error: 'La factura se está certificando; intenta en un momento' };
  }
  if (!rt.provider)
    return { ok: false, error: 'La facturación no está configurada (FEL_PROVIDER)' };
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: inv.branchId } });
  const res = await rt.provider.void(inv.uuid, reason, contextFor(rt, branch));
  await prisma.invoice.update({
    where: { id: invoiceId },
    data: res.ok
      ? { status: 'VOIDED', voidedAt: new Date(), voidReason: reason, voidError: null }
      : { voidReason: reason, voidError: errText(res.errors) },
  });
  return res.ok ? { ok: true } : { ok: false, error: errText(res.errors) };
}

/** La factura vigente (no anulada, no nota de crédito) de una cuenta. */
export function activeInvoice(db: Db, billId: string) {
  return db.invoice.findFirst({
    where: { billId, docType: { not: 'NCRE' }, status: { not: 'VOIDED' } },
    orderBy: { createdAt: 'desc' },
  });
}

// ─── Reintentos en segundo plano (RF-283) ────────────────────────────────────

export async function retryPending(prisma: PrismaClient, rt: FelRuntime): Promise<number> {
  if (!rt.provider) return 0;
  const since = new Date(Date.now() - FOUR_DAYS);
  const backoff = new Date(Date.now() - rt.cfg.retryMinutes * 60_000);
  const pending = await prisma.invoice.findMany({
    where: {
      status: 'PENDING',
      AND: [
        // Contingencia: hasta el plazo de la SAT (lo revisa certifyInvoice)
        {
          OR: [
            { createdAt: { gte: since }, attempts: { lt: rt.cfg.maxAttempts } },
            { accessNumber: { not: null } },
          ],
        },
        { OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: backoff } }] },
      ],
    },
    select: { id: true },
    take: 25,
    orderBy: { createdAt: 'asc' },
  });
  let done = 0;
  for (const p of pending)
    if ((await certifyInvoice(prisma, rt, p.id)).status === 'CERTIFIED') done++;
  return done;
}

// ─── Lo que se imprime ───────────────────────────────────────────────────────

export function toReceiptInvoice(rt: FelRuntime, inv: InvoiceRow): ReceiptInvoice {
  const certified = inv.status === 'CERTIFIED' && !!inv.uuid;
  const issuerNit = inv.issuerNit || rt.cfg.digifact.nit;
  const qrUrl =
    certified && inv.serie && inv.number
      ? certifiedQrUrl(issuerNit, inv.serie, inv.number)
      : inv.accessNumber
        ? contingencyQrUrl(inv.accessNumber, issuerNit, inv.receiverId, inv.total.toNumber())
        : null;
  const certifier =
    inv.environment === 'mock'
      ? { name: 'SIMULADOR (sin validez fiscal)', nit: '0000000' }
      : DIGIFACT;
  return {
    id: toApiId(inv.id),
    status: inv.status as ReceiptInvoice['status'],
    docType: inv.docType,
    docTypeName: DTE_TYPE_NAMES[inv.docType] ?? inv.docType,
    internalRef: inv.internalRef,
    receiverId: inv.receiverId,
    receiverName: inv.receiverName,
    total: inv.total.toFixed(2),
    taxTotal: inv.taxTotal.toFixed(2),
    issuedAt: inv.issuedAt.toISOString(),
    accessNumber: inv.accessNumber,
    uuid: inv.uuid,
    serie: inv.serie,
    number: inv.number,
    certifiedAt: inv.certifiedAt?.toISOString() ?? null,
    issuerNit,
    issuerName: inv.issuerName,
    establishmentCode: inv.establishmentCode || rt.cfg.digifact.establishment,
    phrases: phrases(rt),
    certifierName: certifier.name,
    certifierNit: certifier.nit,
    environment: inv.environment,
    qrUrl,
    pdfUrl: certified ? felDocPdfPath(inv.uuid!) : null,
    error: inv.error,
  };
}

/** Datos del emisor para imprimir sin conexión (GET /api/fel/receipt-info). */
export async function receiptInfo(db: Db, rt: FelRuntime) {
  const me = await issuer(rt, db);
  return {
    enabled: !!rt.provider,
    docType: rt.cfg.docType,
    docTypeName: DTE_TYPE_NAMES[rt.cfg.docType] ?? rt.cfg.docType,
    issuerNit: me.nit,
    issuerName: me.name,
    establishmentCode: rt.cfg.digifact.establishment,
    phrases: phrases(rt),
    certifierName: rt.cfg.provider === 'mock' ? 'SIMULADOR (sin validez fiscal)' : DIGIFACT.name,
    certifierNit: rt.cfg.provider === 'mock' ? '0000000' : DIGIFACT.nit,
    environment: rt.provider?.environment ?? 'none',
    cfMaxTotal: rt.cfg.cfMaxTotal,
  };
}

export { issuer as felIssuer };
export type { DteLine };
