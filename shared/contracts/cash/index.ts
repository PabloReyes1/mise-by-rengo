// Contrato v1 de caja: cajas, turnos y movimientos (Docs/08 §2.8, Docs/07 §4.5, Docs/05 paso 1).
// Dueño: Pablito. Reasignado a Deniscito (doc 17 §3.1, H3 #18).
import { z } from 'zod';
import { authorizationSchema } from '../auth/index.js';
import { idSchema, isoDateTimeSchema, moneySchema } from '../common/index.js';

export const FLOAT_MODES = ['FIJO', 'VARIABLE'] as const;
/** Conteo por denominación en el corte (PA-025) */
export const COUNT_MODES = ['OPCIONAL', 'OBLIGATORIO'] as const;
export const SHIFT_STATUSES = ['ABIERTO', 'EN_CORTE', 'CERRADO_PROVISIONAL', 'CERRADO'] as const;
export const MOVEMENT_TYPES = ['DEPOSITO', 'RETIRO', 'REVERSO_REAPERTURA'] as const;

export const shiftSummarySchema = z.object({
  id: idSchema,
  cashRegisterId: idSchema,
  status: z.enum(SHIFT_STATUSES),
  openedBy: idSchema,
  openedByName: z.string(),
  openedAt: isoDateTimeSchema,
  openingFloat: moneySchema,
  depositsTotal: moneySchema,
  withdrawalsTotal: moneySchema,
  /** Cobros en efectivo del turno (llegan con el cobro, #19) */
  cashSalesTotal: moneySchema,
  /**
   * Efectivo esperado en el cajón. null si el usuario no tiene cash.view_expected: el corte es "a
   * ciegas" (Docs/03 §3)
   */
  expectedCash: moneySchema.nullable(),
});
export type ShiftSummary = z.infer<typeof shiftSummarySchema>;

export const cashRegisterSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** FIJO: el fondo lo pone el sistema; VARIABLE: lo escribe el cajero (PA-024) */
  openingFloatMode: z.enum(FLOAT_MODES),
  openingFloatAmount: moneySchema,
  countByDenomination: z.enum(COUNT_MODES),
  /** Caja principal: recibe el efectivo que cobran los meseros (PA-052) */
  isMain: z.boolean(),
  active: z.boolean(),
  /** Fondo sugerido para el próximo turno (lo que quedó en el último corte) en cajas VARIABLE */
  suggestedFloat: moneySchema.nullable(),
  openShift: shiftSummarySchema.nullable(),
});
export type CashRegister = z.infer<typeof cashRegisterSchema>;

// GET /api/cash-registers (autenticado): las activas de la sucursal. Con ?all=true
// (config.restaurant, H3 #21) también las inactivas, para administrarlas
export const cashRegistersResponseSchema = z.array(cashRegisterSchema);
export const listCashRegistersQuerySchema = z.object({ all: z.enum(['true', 'false']).optional() });

const registerFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre').max(40),
  openingFloatMode: z.enum(FLOAT_MODES),
  /** Fondo de cada turno si es FIJO (en VARIABLE se ignora) */
  openingFloatAmount: moneySchema,
  countByDenomination: z.enum(COUNT_MODES),
  /** Marcarla principal le quita la marca a la otra de la sucursal (PA-052) */
  isMain: z.boolean(),
});

// POST /api/cash-registers (config.restaurant) — idempotente por id, en la sucursal del dispositivo
export const createCashRegisterRequestSchema = registerFieldsSchema.extend({ id: idSchema });
export type CreateCashRegisterRequest = z.infer<typeof createCashRegisterRequestSchema>;

// PUT /api/cash-registers/:id (config.restaurant)
export const updateCashRegisterRequestSchema = registerFieldsSchema.extend({ active: z.boolean() });
export type UpdateCashRegisterRequest = z.infer<typeof updateCashRegisterRequestSchema>;

// POST /api/shifts (cash.open_shift) — solo en línea (PA-042); idempotente por id
export const openShiftRequestSchema = z.object({
  id: idSchema,
  cashRegisterId: idSchema,
  /** En cajas FIJO se ignora: el servidor usa el monto configurado */
  openingFloat: moneySchema,
});

export const cashMovementSchema = z.object({
  id: idSchema,
  shiftId: idSchema,
  type: z.enum(MOVEMENT_TYPES),
  amount: moneySchema,
  reasonId: idSchema.nullable(),
  reasonName: z.string().nullable(),
  note: z.string().nullable(),
  userName: z.string(),
  /** Quien autorizó con 🔑, si hizo falta (comprobante, Docs/11 §4.5) */
  authorizedByName: z.string().nullable(),
  at: isoDateTimeSchema,
});
export type CashMovement = z.infer<typeof cashMovementSchema>;

// POST /api/shifts/:id/movements (cash.movement; 🔑 si falta) — retiro o depósito, idempotente por id
export const createMovementRequestSchema = z.object({
  id: idSchema,
  type: z.enum(['DEPOSITO', 'RETIRO']),
  amount: moneySchema.refine((a) => Number(a) > 0, 'El monto tiene que ser mayor que cero'),
  reasonId: idSchema,
  note: z.string().trim().max(140).optional(),
  authorization: authorizationSchema.optional(),
});

// GET /api/shifts/:id (cash.open_shift)
export const shiftDetailSchema = shiftSummarySchema.extend({
  movements: z.array(cashMovementSchema),
});
export type ShiftDetail = z.infer<typeof shiftDetailSchema>;

// ---------------------------------------------------------------------------
// Corte de caja (Docs/05 paso 13, Docs/11 §4.4). H3 #20, reasignado a Deniscito.
// ---------------------------------------------------------------------------

// POST /api/shifts/:id/start-close (cash.close_shift): ABIERTO → EN_CORTE, ya no recibe efectivo

export const denominationCountSchema = z.object({
  denomination: moneySchema,
  quantity: z.int().min(0).max(100_000),
});

// POST /api/shifts/:id/close (cash.close_shift)
export const closeShiftRequestSchema = z.object({
  countedCash: moneySchema,
  /** Obligatorio si la caja cuenta por denominación (PA-025) */
  counts: z.array(denominationCountSchema).max(30).optional(),
  /** Obligatorio si la diferencia pasa el umbral (client_settings.cash_diff_threshold) */
  comment: z.string().trim().max(500).optional(),
  /**
   * Corte hecho sin conexión (PA-042, Docs/09 §4.3): el esperado que calculó el dispositivo y la
   * hora del corte. El servidor recalcula con todo lo que llegó y, si no coincide, crea el
   * conflicto CORTE_DIFERENTE
   */
  provisional: z.object({ expectedCash: moneySchema, closedAt: isoDateTimeSchema }).optional(),
});

/** Reporte del corte, congelado al cerrar (reports_snapshot). */
export const shiftReportSchema = z.object({
  shiftId: idSchema,
  cashRegisterName: z.string(),
  status: z.enum(SHIFT_STATUSES),
  openedByName: z.string(),
  openedAt: isoDateTimeSchema,
  closedByName: z.string().nullable(),
  closedAt: isoDateTimeSchema.nullable(),
  openingFloat: moneySchema,
  salesByMethod: z.array(z.object({ method: z.string(), count: z.int(), amount: moneySchema })),
  totalCollected: moneySchema,
  tipsTotal: moneySchema,
  cashSales: moneySchema,
  deposits: z.object({ count: z.int(), amount: moneySchema }),
  withdrawals: z.object({ count: z.int(), amount: moneySchema }),
  reversals: z.object({ count: z.int(), amount: moneySchema }),
  /** null antes de cerrar si quien cuenta no tiene cash.view_expected (corte a ciegas) */
  expectedCash: moneySchema.nullable(),
  countedCash: moneySchema.nullable(),
  /** contado − esperado (negativo = faltante) */
  difference: z.string().nullable(),
  comment: z.string().nullable(),
  /** Corte hecho sin conexión y el esperado que calculó el dispositivo (Docs/09 §4.3) */
  closedOffline: z.boolean(),
  provisionalExpectedCash: moneySchema.nullable(),
  counts: z.array(denominationCountSchema),
  billsPaid: z.int(),
  discountsTotal: moneySchema,
  netSales: moneySchema,
});
export type ShiftReport = z.infer<typeof shiftReportSchema>;
