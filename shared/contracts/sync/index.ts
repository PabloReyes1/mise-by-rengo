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

// ---------------------------------------------------------------------------
// Conflictos (Docs/09 §6.3 y §6.4, Docs/08: sync.resolve_conflicts)
// ---------------------------------------------------------------------------

export const CONFLICT_TYPES = [
  'PAGO_DUPLICADO',
  'DIFERENCIA_DE_PAGO',
  'ITEM_EN_CUENTA_PAGADA',
  'QR_SIN_ORIGEN',
  'CORTE_DIFERENTE',
  'MESA_DOBLE',
  'CANCELACION_SOBRE_PAGADA',
  'PRECIO_CAMBIADO',
  'PASE_DOBLE',
] as const;
export type ConflictType = (typeof CONFLICT_TYPES)[number];

export const conflictSchema = z.object({
  id: idSchema,
  type: z.enum(CONFLICT_TYPES),
  status: z.enum(['ABIERTO', 'RESUELTO']),
  /** Qué pasó, en una frase para el gerente */
  summary: z.string(),
  entities: z.record(z.string(), z.string()),
  detail: z.record(z.string(), z.unknown()),
  deviceName: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  resolution: z.enum(['ACEPTADO', 'DESCARTADO']).nullable(),
  note: z.string().nullable(),
  resolvedByName: z.string().nullable(),
  resolvedAt: isoDateTimeSchema.nullable(),
});
export type Conflict = z.infer<typeof conflictSchema>;

// GET /api/sync/conflicts?status=ABIERTO (sync.resolve_conflicts)
export const listConflictsQuerySchema = z.object({
  status: z.enum(['ABIERTO', 'RESUELTO']).default('ABIERTO'),
});
export const conflictsResponseSchema = z.array(conflictSchema);

// POST /api/sync/conflicts/:id/resolve (sync.resolve_conflicts)
export const resolveConflictRequestSchema = z.object({
  resolution: z.enum(['ACEPTADO', 'DESCARTADO']),
  note: z.string().trim().min(1, 'Escribe qué se hizo').max(300),
});
export type ResolveConflictRequest = z.infer<typeof resolveConflictRequestSchema>;

// GET /api/sync/conflicts/count (autenticado): insignia en la barra del gerente y la caja
export const conflictCountResponseSchema = z.object({ open: z.int().min(0) });

// POST /api/sync/qr-orphans (dispositivo): una copia por QR cuyo original no llegó en 24 h
export const QR_ORPHAN_HOURS = 24;
export const qrOrphanRequestSchema = z.object({ payload: qrPayloadSchema });

// POST /api/sync/connectivity-logs (dispositivo): cortes de conexión (Docs/09 §12, RPT-061)
export const connectivityLogSchema = z.object({
  id: idSchema,
  offlineFrom: isoDateTimeSchema,
  offlineTo: isoDateTimeSchema,
  pendingOpsMax: z.int().min(0).max(100_000),
  networkType: z.string().max(20).nullable(),
});
export type ConnectivityLogEntry = z.infer<typeof connectivityLogSchema>;
export const connectivityLogsRequestSchema = z.object({
  logs: z.array(connectivityLogSchema).min(1).max(100),
});

// POST /api/sync/push (dispositivo, Docs/09 §4.2 regla 4): la outbox manda en un lote, en orden, las
// acciones que guardó. Cada una es la misma petición REST que haría sola (ruta, método, cuerpo y su
// Idempotency-Key): el servidor la aplica con las mismas reglas y permisos y responde por acción.
export const SYNC_PUSH_MAX = 50;
export const SYNC_OP_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const syncPushOperationSchema = z.object({
  idempotencyKey: z.string().regex(/^[0-9A-Za-z_-]{16,64}$/),
  method: z.enum(SYNC_OP_METHODS),
  /** Ruta sin /api, ej. '/orders' */
  path: z.string().regex(/^\/[A-Za-z0-9/_-]{1,200}$/),
  body: z.unknown().optional(),
  /** Entidad afectada: si una acción anterior del lote sobre la misma fue rechazada, esta no se aplica */
  entityId: z.string().max(64).optional(),
  clientCreatedAt: isoDateTimeSchema.optional(),
});
export type SyncPushOperation = z.infer<typeof syncPushOperationSchema>;
export const syncPushRequestSchema = z.object({
  operations: z.array(syncPushOperationSchema).min(1).max(SYNC_PUSH_MAX),
});
export type SyncPushRequest = z.infer<typeof syncPushRequestSchema>;
/**
 * APLICADA: hecha ahora. DUPLICADA: ya se había hecho (misma respuesta que la primera vez).
 * RECHAZADA: error de negocio, no se reintenta. REINTENTAR: falla pasajera (sesión, servidor,
 * límite); el lote se detiene ahí y lo que sigue vuelve como NO_PROCESADA, en el mismo orden.
 */
export const SYNC_OP_RESULTS = [
  'APLICADA',
  'DUPLICADA',
  'RECHAZADA',
  'REINTENTAR',
  'NO_PROCESADA',
] as const;
export type SyncOpResult = (typeof SYNC_OP_RESULTS)[number];
export const syncPushResultSchema = z.object({
  idempotencyKey: z.string(),
  result: z.enum(SYNC_OP_RESULTS),
  statusCode: z.int(),
  body: z.unknown(),
});
export type SyncPushResult = z.infer<typeof syncPushResultSchema>;
export const syncPushResponseSchema = z.object({ results: z.array(syncPushResultSchema) });
export type SyncPushResponse = z.infer<typeof syncPushResponseSchema>;

// GET /api/sync/pull?sinceSeq= (dispositivo, Docs/08 §3.3): los eventos de tiempo real que se
// perdió, por REST (sirve también cuando el socket no conecta pero la API sí). `resync`: hay que
// recargar todo (se borraron eventos o son demasiados).
export const syncPullQuerySchema = z.object({ sinceSeq: z.coerce.number().int().min(0) });
export const syncPullResponseSchema = z.object({
  resync: z.boolean(),
  lastSeq: z.int().min(0),
  events: z.array(
    z.object({
      seq: z.int(),
      event: z.string(),
      at: isoDateTimeSchema,
      branchId: idSchema,
      data: z.unknown(),
    }),
  ),
});
export type SyncPullResponse = z.infer<typeof syncPullResponseSchema>;
