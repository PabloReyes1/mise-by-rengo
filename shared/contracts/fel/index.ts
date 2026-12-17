// Contrato v1 del módulo fel (Docs/22 §6). Dueño: Deniscito.
import { z } from 'zod';
import { idSchema, isoDateTimeSchema, moneySchema } from '../common/index.js';

export const INVOICE_STATUSES = ['PENDING', 'CERTIFIED', 'FAILED', 'VOIDED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** Número de acceso de contingencia: 9 dígitos, de 100000000 a 999999999 (SAT anexo 5.4) */
export const accessNumberSchema = z.string().regex(/^[1-9]\d{8}$/, 'Número de acceso inválido');

/** Lo que pide quien cobra (POST /api/bills/:id/pay, campo `invoice`) */
export const invoiceRequestSchema = z.object({
  /** NIT (con o sin guion), CUI (13 dígitos) o "CF" */
  receiverId: z.string().trim().min(1).max(20),
  receiverName: z.string().trim().max(160).optional(),
  email: z.string().trim().email().max(120).optional(),
  /** El dispositivo cobró sin internet: imprimió el documento en contingencia (Docs/22 §5.2) */
  contingency: z
    .object({ accessNumber: accessNumberSchema, issuedAt: isoDateTimeSchema })
    .optional(),
});
export type InvoiceRequest = z.infer<typeof invoiceRequestSchema>;

/** Datos del emisor para imprimir, también sin conexión (GET /api/fel/receipt-info) */
export const felReceiptInfoSchema = z.object({
  enabled: z.boolean(),
  docType: z.string(),
  docTypeName: z.string(),
  issuerNit: z.string(),
  issuerName: z.string(),
  establishmentCode: z.string(),
  /** Textos de las frases del RTU, ya listos para imprimir */
  phrases: z.array(z.string()),
  certifierName: z.string(),
  certifierNit: z.string(),
  environment: z.string(),
  cfMaxTotal: z.number(),
});
export type FelReceiptInfo = z.infer<typeof felReceiptInfoSchema>;

/** La factura tal como se imprime en el recibo (Docs/22 §7) */
export const receiptInvoiceSchema = z.object({
  id: idSchema,
  status: z.enum(INVOICE_STATUSES),
  docType: z.string(),
  docTypeName: z.string(),
  internalRef: z.string(),
  receiverId: z.string(),
  receiverName: z.string(),
  total: moneySchema,
  taxTotal: moneySchema,
  issuedAt: isoDateTimeSchema,
  accessNumber: z.string().nullable(),
  uuid: z.string().nullable(),
  serie: z.string().nullable(),
  number: z.string().nullable(),
  certifiedAt: isoDateTimeSchema.nullable(),
  issuerNit: z.string(),
  issuerName: z.string(),
  establishmentCode: z.string(),
  phrases: z.array(z.string()),
  certifierName: z.string(),
  certifierNit: z.string(),
  environment: z.string(),
  /** URL del QR del verificador SAT (certificada o contingencia) */
  qrUrl: z.string().nullable(),
  /** Enlace firmado al PDF (Docs/22 §6), solo certificada */
  pdfUrl: z.string().nullable(),
  error: z.string().nullable(),
});
export type ReceiptInvoice = z.infer<typeof receiptInvoiceSchema>;

/** Fila de Administración › Facturas */
export const invoiceRowSchema = receiptInvoiceSchema.extend({
  billId: idSchema,
  billName: z.string(),
  folio: z.string().nullable(),
  branchName: z.string(),
  parentInvoiceId: idSchema.nullable(),
  reason: z.string().nullable(),
  attempts: z.number().int(),
  voidedAt: isoDateTimeSchema.nullable(),
  voidReason: z.string().nullable(),
  voidError: z.string().nullable(),
  /** Se puede hacer nota de crédito (contribuyente general, certificada, con saldo) */
  canCredit: z.boolean(),
  /** Lo que queda por acreditar */
  creditable: moneySchema,
  /** Productos facturados (para la nota de crédito por ítems) */
  items: z.array(
    z.object({ orderItemId: idSchema, description: z.string(), quantity: z.number() }),
  ),
});
export type InvoiceRow = z.infer<typeof invoiceRowSchema>;

export const invoiceListQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
});

export const felStatusSchema = z.object({
  provider: z.string(),
  environment: z.string(),
  configured: z.boolean(),
  issuerNit: z.string(),
  issuerName: z.string(),
  docType: z.string(),
  afiliacion: z.string(),
  phrases: z.array(z.string()),
  /** Bolsón anual (Docs/21 §9) */
  quota: z.object({
    total: z.number().int().nullable(),
    used: z.number().int(),
    periodStart: z.string().nullable(),
    periodEnd: z.string().nullable(),
  }),
  pending: z.number().int(),
  failed: z.number().int(),
  voidFailed: z.number().int(),
});
export type FelStatus = z.infer<typeof felStatusSchema>;

export const taxIdLookupSchema = z.object({
  valid: z.boolean(),
  found: z.boolean(),
  kind: z.enum(['NIT', 'CUI']),
  taxId: z.string(),
  name: z.string().nullable(),
  message: z.string().nullable(),
});
export type TaxIdLookupResult = z.infer<typeof taxIdLookupSchema>;

export const voidInvoiceRequestSchema = z.object({ reason: z.string().trim().min(3).max(250) });
export const reissueInvoiceRequestSchema = z.object({
  receiverId: z.string().trim().min(1).max(20),
  receiverName: z.string().trim().max(160).optional(),
  reason: z.string().trim().min(3).max(250).optional(),
});
export const creditNoteRequestSchema = z.object({
  reason: z.string().trim().min(3).max(250),
  /** Por ítems de la cuenta, o un monto parejo sobre el total */
  items: z
    .array(z.object({ orderItemId: idSchema, quantity: z.number().int().positive() }))
    .optional(),
  amount: moneySchema.optional(),
});
export type CreditNoteRequest = z.infer<typeof creditNoteRequestSchema>;

export const contingencyPeriodSchema = z.object({
  key: z.string(),
  branchName: z.string(),
  issuerNit: z.string(),
  establishmentCode: z.string(),
  from: isoDateTimeSchema,
  to: isoDateTimeSchema,
  count: z.number().int(),
  certified: z.number().int(),
  pending: z.number().int(),
  reason: z.string(),
  notifiedAt: isoDateTimeSchema.nullable(),
  invoiceIds: z.array(idSchema),
});
export type ContingencyPeriod = z.infer<typeof contingencyPeriodSchema>;
export const contingencyNotifiedRequestSchema = z.object({ invoiceIds: z.array(idSchema).min(1) });
