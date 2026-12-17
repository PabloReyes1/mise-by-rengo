// Recibo (Docs/11 §4.3): folio, mesa, cajero, ítems, descuentos, propina, total pagado, pagos con
// referencia, efectivo recibido y cambio, NIT/CF. Reimpresión marcada. Con factura FEL (Docs/22 §7)
// el mismo recibo sale como factura certificada, en contingencia o "pendiente de certificar".
import type { FelReceiptInfo, ReceiptInvoice } from '@mise/shared/contracts/fel';
import type { PrintDocument, PrintLine } from '../layout.js';

export interface ReciboInput {
  restaurant: string;
  legalLine?: string | null;
  folio: string;
  /** Ya formateada */
  paidAt: string;
  /** "Mesa 5 · Cuenta 1" o "Para llevar" */
  where: string;
  cashier: string;
  waiter: string;
  customer: string;
  items: { quantity: number; name: string; amount: string }[];
  subtotal: string;
  discount: string | null;
  tip: string | null;
  total: string;
  payments: { label: string; amount: string }[];
  /** Efectivo recibido y cambio, si hubo efectivo */
  cash: { tendered: string; change: string } | null;
  reprint: boolean;
  legend: string;
  footer?: string;
  /** Factura FEL de la cuenta (Docs/22 §7); los textos ya vienen formateados */
  fel?: ReciboFel | null;
}

export interface ReciboFel {
  /** CERTIFIED = certificada; CONTINGENCY = con número de acceso; PENDING = todavía sin certificar */
  mode: 'CERTIFIED' | 'CONTINGENCY' | 'PENDING';
  docTypeName: string;
  issuerName: string;
  issuerNit: string;
  establishment: string;
  serie: string | null;
  number: string | null;
  uuid: string | null;
  /** Fecha de certificación o de emisión (contingencia), ya formateada */
  date: string;
  accessNumber: string | null;
  receiver: string;
  /** Total de la factura (sin propina) e IVA incluido, formateados */
  total: string;
  tax: string | null;
  phrases: string[];
  certifier: string;
  qrUrl: string | null;
  test: boolean;
}

const CONTINGENCY_FOOTER =
  'Emisión en contingencia, obtenga su DTE certificado en el sitio www.sat.gob.gt/fel';

function felHeader(f: ReciboFel): PrintLine[] {
  const out: PrintLine[] = [
    { kind: 'text', text: f.issuerName, align: 'center' },
    {
      kind: 'text',
      text: `NIT ${f.issuerNit} · Establecimiento ${f.establishment}`,
      align: 'center',
    },
    { kind: 'rule', char: '=' },
  ];
  if (f.mode === 'CONTINGENCY') {
    out.push(
      { kind: 'text', text: 'DOCUMENTO EN CONTINGENCIA', align: 'center', bold: true },
      { kind: 'text', text: f.docTypeName.toUpperCase(), align: 'center' },
      { kind: 'pair', left: 'Número de acceso', right: f.accessNumber ?? '' },
      { kind: 'pair', left: 'Emitido', right: f.date },
    );
  } else if (f.mode === 'CERTIFIED') {
    out.push(
      {
        kind: 'text',
        text: f.docTypeName.toUpperCase(),
        align: 'center',
        bold: true,
        size: 'tall',
      },
      { kind: 'pair', left: `Serie ${f.serie ?? ''}`, right: `No. ${f.number ?? ''}` },
      { kind: 'text', text: `Autorización: ${f.uuid ?? ''}` },
      { kind: 'pair', left: 'Certificada', right: f.date },
    );
  } else {
    out.push(
      { kind: 'text', text: 'RECIBO', align: 'center', bold: true, size: 'tall' },
      { kind: 'text', text: 'Factura pendiente de certificar', align: 'center' },
    );
  }
  if (f.test) out.push({ kind: 'text', text: 'PRUEBA · SIN VALIDEZ FISCAL', align: 'center' });
  out.push({ kind: 'text', text: `Receptor: ${f.receiver}` });
  return out;
}

function felFooter(f: ReciboFel): PrintLine[] {
  if (f.mode === 'PENDING') return [];
  return [
    { kind: 'pair', left: 'Total de la factura', right: f.total, bold: true },
    ...(f.tax ? [{ kind: 'pair', left: 'IVA incluido', right: f.tax } as PrintLine] : []),
    ...f.phrases.map((p): PrintLine => ({ kind: 'text', text: p, align: 'center' })),
    { kind: 'text', text: `Certificador: ${f.certifier}`, align: 'center' },
    ...(f.mode === 'CONTINGENCY'
      ? [{ kind: 'text', text: CONTINGENCY_FOOTER, align: 'center' } as PrintLine]
      : []),
  ];
}

export function reciboDocument(r: ReciboInput): PrintDocument {
  const fel = r.fel ?? null;
  return {
    title: fel && fel.mode !== 'PENDING' ? `Factura ${r.folio}` : `Recibo ${r.folio}`,
    ...(fel?.qrUrl && fel.mode !== 'PENDING' ? { footerQr: fel.qrUrl } : {}),
    lines: [
      { kind: 'text', text: r.restaurant.toUpperCase(), align: 'center', bold: true },
      ...(r.legalLine ? [{ kind: 'text', text: r.legalLine, align: 'center' } as PrintLine] : []),
      ...(fel
        ? felHeader(fel)
        : [
            { kind: 'rule', char: '=' } as PrintLine,
            {
              kind: 'text',
              text: 'RECIBO',
              align: 'center',
              bold: true,
              size: 'tall',
            } as PrintLine,
          ]),
      ...(r.reprint ? [{ kind: 'text', text: 'REIMPRESIÓN', align: 'center' } as PrintLine] : []),
      { kind: 'rule' },
      { kind: 'pair', left: `Recibo: ${r.folio}`, right: r.paidAt },
      { kind: 'text', text: r.where },
      { kind: 'pair', left: `Cajero: ${r.cashier}`, right: `Mesero: ${r.waiter}` },
      ...(fel ? [] : [{ kind: 'text', text: `Cliente: ${r.customer}` } as PrintLine]),
      { kind: 'rule' },
      ...r.items.map((i): PrintLine => ({
        kind: 'pair',
        left: `${i.quantity} ${i.name}`,
        right: i.amount,
      })),
      { kind: 'rule' },
      { kind: 'pair', left: 'Subtotal', right: r.subtotal },
      ...(r.discount
        ? [{ kind: 'pair', left: 'Descuento', right: `-${r.discount}` } as PrintLine]
        : []),
      ...(r.tip ? [{ kind: 'pair', left: 'Propina', right: r.tip } as PrintLine] : []),
      { kind: 'rule', char: '=' },
      { kind: 'pair', left: 'TOTAL PAGADO', right: r.total, bold: true, size: 'tall' },
      { kind: 'rule', char: '=' },
      ...r.payments.map((p): PrintLine => ({ kind: 'pair', left: p.label, right: p.amount })),
      ...(r.cash
        ? [
            { kind: 'pair', left: 'Efectivo recibido', right: r.cash.tendered } as PrintLine,
            { kind: 'pair', left: 'Cambio', right: r.cash.change } as PrintLine,
          ]
        : []),
      { kind: 'rule' },
      ...(fel ? felFooter(fel) : []),
      { kind: 'text', text: 'Precios incluyen impuestos.', align: 'center' },
      ...(fel && fel.mode !== 'PENDING'
        ? []
        : [{ kind: 'text', text: r.legend, align: 'center' } as PrintLine]),
      ...(r.footer ? [{ kind: 'text', text: r.footer, align: 'center' } as PrintLine] : []),
      { kind: 'rule', char: '=' },
    ],
  };
}

interface FelFormat {
  money: (amount: string) => string;
  dateTime: (iso: string) => string;
}

/** Factura del servidor → bloque del recibo. */
export function reciboFelFrom(inv: ReceiptInvoice, f: FelFormat): ReciboFel {
  const mode =
    inv.status === 'CERTIFIED' ? 'CERTIFIED' : inv.accessNumber ? 'CONTINGENCY' : 'PENDING';
  return {
    mode,
    docTypeName: inv.docTypeName,
    issuerName: inv.issuerName,
    issuerNit: inv.issuerNit,
    establishment: inv.establishmentCode,
    serie: inv.serie,
    number: inv.number,
    uuid: inv.uuid,
    date: f.dateTime(mode === 'CERTIFIED' ? (inv.certifiedAt ?? inv.issuedAt) : inv.issuedAt),
    accessNumber: inv.accessNumber,
    receiver: `${inv.receiverId} · ${inv.receiverName}`,
    total: f.money(inv.total),
    tax: inv.taxTotal !== '0.00' ? f.money(inv.taxTotal) : null,
    phrases: inv.phrases,
    certifier: `${inv.certifierName} · NIT ${inv.certifierNit}`,
    qrUrl: inv.qrUrl,
    test: inv.environment !== 'production',
  };
}

/** Documento en contingencia armado en el dispositivo cuando cobró sin internet (Docs/22 §5.2). */
export function reciboFelOffline(
  info: FelReceiptInfo,
  c: {
    accessNumber: string;
    issuedAt: string;
    receiverId: string;
    receiverName: string;
    total: string;
  },
  f: FelFormat,
): ReciboFel {
  const receiver = c.receiverId.toUpperCase() === 'CF' ? 'CF' : c.receiverId;
  const total = Number(c.total);
  const tax = info.docType === 'FACT' ? (total - total / 1.12).toFixed(2) : null;
  return {
    mode: 'CONTINGENCY',
    docTypeName: info.docTypeName,
    issuerName: info.issuerName,
    issuerNit: info.issuerNit,
    establishment: info.establishmentCode,
    serie: null,
    number: null,
    uuid: null,
    date: f.dateTime(c.issuedAt),
    accessNumber: c.accessNumber,
    receiver: `${receiver} · ${c.receiverName || (receiver === 'CF' ? 'Consumidor Final' : 'Cliente')}`,
    total: f.money(c.total),
    tax: tax ? f.money(tax) : null,
    phrases: info.phrases,
    certifier: `${info.certifierName} · NIT ${info.certifierNit}`,
    qrUrl: `https://portal.sat.gob.gt/portal/verificador-integrado/?tipo=contingencia&numero=${c.accessNumber}&emisor=${encodeURIComponent(info.issuerNit)}&receptor=${encodeURIComponent(receiver)}&monto=${total.toFixed(2)}`,
    test: info.environment !== 'production',
  };
}
