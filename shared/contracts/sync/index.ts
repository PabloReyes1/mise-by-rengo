// Contrato de sync (Docs/09 §4 y §6.5). Dueño: Pablito; el traspaso por QR lo hizo Deniscito
// (diseño conjunto KDS sin conexión + #23, doc 17 §3.1).
//
// Traspaso por QR: sin internet los dispositivos no se ven entre sí. Lo que se pasan es una copia
// que una persona muestra en un QR y otra escanea. La copia lleva los mismos ULID del dispositivo
// que la creó; al llegar el original del servidor se une por id.
import { z } from 'zod';
import { idSchema, isoDateTimeSchema, moneySchema } from '../common/index.js';
import { tempFolioSchema } from '../orders/index.js';

/** Tipos de QR: comanda (a cocina), pre-cuenta (a caja). */
export const QR_KINDS = { comanda: 'K', precuenta: 'P' } as const;
export type QrKind = (typeof QR_KINDS)[keyof typeof QR_KINDS];

const header = {
  /** Sucursal y dispositivo que generó el QR */
  branchId: idSchema,
  deviceId: idSchema,
  /** Hora del dispositivo al generar el QR */
  createdAt: isoDateTimeSchema,
};

const nameListSchema = z.array(z.string().max(120)).max(40);

/** Línea de la comanda como la ve cocina (nombres incluidos: el KDS no tiene el menú). */
export const qrComandaItemSchema = z.object({
  id: idSchema,
  quantity: z.int().min(1).max(999),
  name: z.string().max(120),
  modifiers: nameListSchema,
  components: z.array(z.object({ name: z.string().max(120), modifiers: nameListSchema })).max(10),
  note: z.string().max(200).nullable(),
});

export const qrComandaSchema = z.object({
  kind: z.literal('K'),
  ...header,
  order: z.object({
    id: idSchema,
    occupancyId: idSchema,
    roundNumber: z.int().min(1),
    tempFolio: tempFolioSchema.nullable(),
    /** "5 · Salón"; null en para llevar */
    table: z.string().nullable(),
    customerName: z.string().nullable(),
    waiterName: z.string(),
    guests: z.int().nullable(),
    sentAt: isoDateTimeSchema,
    items: z.array(qrComandaItemSchema).min(1).max(100),
  }),
});
export type QrComanda = z.infer<typeof qrComandaSchema>;

/** Línea de la pre-cuenta: lo necesario para cobrar e imprimir el recibo en caja. */
export const qrPrecuentaItemSchema = z.object({
  id: idSchema,
  quantity: z.int().min(1).max(999),
  name: z.string().max(120),
  /** Modificadores y componentes en una línea */
  detail: z.string().max(300),
  lineTotal: moneySchema,
});

export const qrPrecuentaSchema = z.object({
  kind: z.literal('P'),
  ...header,
  bill: z.object({
    id: idSchema,
    occupancyId: idSchema,
    name: z.string(),
    /** "Mesa 5" o "Para llevar" */
    where: z.string(),
    waiterName: z.string(),
    tempFolio: tempFolioSchema.nullable(),
    items: z.array(qrPrecuentaItemSchema).min(1).max(100),
    subtotal: moneySchema,
    discount: moneySchema,
    total: moneySchema,
  }),
});
export type QrPrecuenta = z.infer<typeof qrPrecuentaSchema>;

export const qrPayloadSchema = z.discriminatedUnion('kind', [qrComandaSchema, qrPrecuentaSchema]);
export type QrPayload = z.infer<typeof qrPayloadSchema>;

// GET /api/sync/offline-key (dispositivo): llaves para firmar y verificar los QR de la sucursal.
// La actual y la anterior (cambia al dar de baja un dispositivo; un QR recién hecho sigue valiendo).
export const offlineKeySchema = z.object({ version: z.int().min(1).max(255), key: z.string() });
export const offlineKeysResponseSchema = z.object({
  branchId: idSchema,
  keys: z.array(offlineKeySchema).min(1).max(2),
});
export type OfflineKey = z.infer<typeof offlineKeySchema>;
export type OfflineKeysResponse = z.infer<typeof offlineKeysResponseSchema>;
