// Contrato v1 de dashboard y reportes (Docs/08 §2.10, Docs/12). Dueño: Deniscito (H4 #24).
// Los montos llegan como string decimal con 2 cifras, redondeados half-up solo al presentar
// (Docs/12 §4 regla 1). Los porcentajes como número con 1 decimal (12.5 = 12.5 %) o null si la
// base es 0 (regla 5: se muestra "—").
import { z } from 'zod';
import { idSchema, isoDateTimeSchema } from '../common/index.js';

/** Fecha de negocio YYYY-MM-DD (día con la hora de corte de la sucursal, Docs/12 §1). */
export const businessDateSchema = z.iso.date();

// ── Catálogo ────────────────────────────────────────────────────────────────

export const REPORT_GROUPS = ['VENTAS', 'COCINA', 'CAJA', 'CONTROL', 'COSTEO'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];
export const REPORT_GROUP_LABEL: Record<ReportGroup, string> = {
  VENTAS: 'Ventas',
  COCINA: 'Cocina y servicio',
  CAJA: 'Caja',
  CONTROL: 'Control',
  COSTEO: 'Rentabilidad y costeo',
};

/** Filtros que un reporte puede declarar (RF-171: los que no aplican se ocultan). */
export const REPORT_FILTERS = [
  'period',
  'branch',
  'groupBy',
  'orderType',
  'category',
  'waiter',
  'register',
  'method',
  'status',
  'user',
  'action',
  'compare',
  'lateMin',
  'onlyBelowTarget',
] as const;
export type ReportFilter = (typeof REPORT_FILTERS)[number];

export const reportInfoSchema = z.object({
  code: z.string(),
  title: z.string(),
  group: z.enum(REPORT_GROUPS),
  description: z.string(),
  /** 💰 pide reports.financial; 🔒 pide reports.audit */
  financial: z.boolean(),
  audit: z.boolean(),
  filters: z.array(z.enum(REPORT_FILTERS)),
});
export type ReportInfo = z.infer<typeof reportInfoSchema>;

// ── Ejecución ───────────────────────────────────────────────────────────────

export const GROUP_BY = ['day', 'week', 'month', 'year'] as const;
export const BILL_STATUSES = ['ABIERTA', 'PRECUENTA', 'PAGADA', 'ELIMINADA'] as const;

export const reportQuerySchema = z
  .object({
    from: businessDateSchema,
    to: businessDateSchema,
    branchId: idSchema.optional(),
    groupBy: z.enum(GROUP_BY).optional(),
    orderType: z.string().max(40).optional(),
    categoryId: idSchema.optional(),
    waiterId: idSchema.optional(),
    registerId: idSchema.optional(),
    methodId: idSchema.optional(),
    status: z.enum(BILL_STATUSES).optional(),
    userId: idSchema.optional(),
    action: z.string().max(80).optional(),
    /** Periodo B del comparativo (RPT-010) */
    compareFrom: businessDateSchema.optional(),
    compareTo: businessDateSchema.optional(),
    /** Umbral de "fuera de tiempo" en minutos (RPT-022); por defecto kds_thresholds.lateMin */
    lateMin: z.coerce.number().int().min(1).max(600).optional(),
    onlyBelowTarget: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  })
  .refine((q) => q.from <= q.to, {
    message: 'La fecha inicial va antes de la final',
    path: ['to'],
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const COLUMN_TYPES = [
  'text',
  'money',
  'integer',
  'number',
  'percent',
  'date',
  'datetime',
  /** Segundos; se muestran como mm:ss */
  'duration',
  'boolean',
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export const reportColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(COLUMN_TYPES),
});
export type ReportColumn = z.infer<typeof reportColumnSchema>;

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const reportRowSchema = z.record(z.string(), cellSchema);
export type ReportRow = z.infer<typeof reportRowSchema>;

export const reportResultSchema = z.object({
  code: z.string(),
  title: z.string(),
  columns: z.array(reportColumnSchema),
  rows: z.array(reportRowSchema),
  /** Fila de totales (mismas llaves que las columnas), si el reporte la tiene */
  totals: reportRowSchema.nullable(),
  /** Avisos para quien lee el reporte (ej. "3 productos vendidos no tienen receta") */
  notes: z.array(z.string()),
  generatedAt: isoDateTimeSchema,
});
export type ReportResult = z.infer<typeof reportResultSchema>;

export const EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export const reportExportQuerySchema = z.object({
  format: z.enum(EXPORT_FORMATS),
  /** Separador del CSV (Docs/12 §1: configurable) */
  separator: z.enum([',', ';', 'tab']).optional(),
});

// ── Dashboard del día (Docs/12 §2) ──────────────────────────────────────────

/** Valor de hoy contra el mismo día de la semana anterior hasta la misma hora. */
export const comparedSchema = z.object({
  value: z.string(),
  previous: z.string(),
  /** null si la base es 0 */
  changePct: z.number().nullable(),
});
export type Compared = z.infer<typeof comparedSchema>;

export const dashboardQuerySchema = z.object({ branchId: idSchema.optional() });

export const dashboardSchema = z.object({
  businessDate: businessDateSchema,
  generatedAt: isoDateTimeSchema,
  /** OWN: un mesero ve solo sus ventas (RF-153) */
  scope: z.enum(['ALL', 'OWN']),
  sales: comparedSchema,
  orders: comparedSchema,
  avgTicket: comparedSchema,
  guests: comparedSchema,
  paymentsByMethod: z.array(
    z.object({ method: z.string(), count: z.number(), amount: z.string() }),
  ),
  openTables: z.number().int(),
  openTakeaway: z.number().int(),
  ordersInKitchen: z.number().int(),
  /** Promedios en segundos */
  prepAvg: comparedSchema,
  deliveryAvg: comparedSchema,
  topProducts: z.array(z.object({ product: z.string(), quantity: z.string(), amount: z.string() })),
  cancellations: z.object({ count: comparedSchema, amount: comparedSchema }),
  reopens: z.number().int(),
  discounts: z.object({ count: comparedSchema, amount: comparedSchema }),
  /** null si el restaurante no registra propinas */
  tips: z.string().nullable(),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// ── Opciones de los filtros (GET /api/reports/options) ─────────────────────

const optionSchema = z.object({ id: idSchema, name: z.string() });

export const reportOptionsSchema = z.object({
  /** Día de negocio de hoy en la sucursal: base de "hoy", "esta semana", etc. */
  businessDate: businessDateSchema,
  branches: z.array(optionSchema),
  /** Personas que aparecen en los reportes (meseros, cajeros, quien autoriza) */
  users: z.array(optionSchema),
  registers: z.array(optionSchema),
  categories: z.array(optionSchema),
  orderTypes: z.array(z.object({ code: z.string(), name: z.string() })),
});
export type ReportOptions = z.infer<typeof reportOptionsSchema>;
