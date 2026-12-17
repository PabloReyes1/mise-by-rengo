// Asistente de IA para reportes (Docs/10, Docs/08 §2.12).
import { z } from 'zod';

const idSchema = z.string();

/** Una pregunta anterior de la sesión, para las de seguimiento (PA-032: vive solo en el navegador). */
export const historyTurnSchema = z.object({
  question: z.string().transform((s) => s.slice(0, 500)),
  summary: z
    .string()
    .transform((s) => s.slice(0, 4000))
    .optional(),
  queries: z
    .array(
      z.object({
        purpose: z
          .string()
          .transform((s) => s.slice(0, 300))
          .optional(),
        sql: z.string().transform((s) => s.slice(0, 8000)),
      }),
    )
    .transform((qs) => qs.slice(-6))
    .optional(),
});
export type HistoryTurn = z.infer<typeof historyTurnSchema>;

/** Máximo de preguntas anteriores que se mandan (Docs/10 §7) */
export const AI_HISTORY_TURNS = 3;

export const askRequestSchema = z.object({
  question: z.string().trim().min(3).max(500),
  branchId: idSchema.optional(),
  // Se recorta en vez de rechazar: un historial largo nunca debe hacer fallar la pregunta
  history: z
    .array(historyTurnSchema)
    .transform((h) => h.slice(-AI_HISTORY_TURNS))
    .optional(),
});
export type AskRequest = z.input<typeof askRequestSchema>;

export const VALUE_FORMATS = ['money', 'number', 'percent', 'text', 'date'] as const;
export const valueFormatSchema = z.enum(VALUE_FORMATS);
export type ValueFormat = z.infer<typeof valueFormatSchema>;

export const CHART_KINDS = ['bar', 'hbar', 'line', 'pie'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type Cell = z.infer<typeof cellSchema>;
const rowSchema = z.record(z.string(), cellSchema);
export type AiRow = z.infer<typeof rowSchema>;

export const blockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('kpis'),
    items: z.array(
      z.object({
        label: z.string(),
        value: cellSchema,
        format: valueFormatSchema,
        note: z.string().optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal('chart'),
    title: z.string().optional(),
    chart: z.enum(CHART_KINDS),
    x: z.string(),
    series: z.array(z.object({ key: z.string(), label: z.string() })),
    format: valueFormatSchema,
    rows: z.array(rowSchema),
  }),
  z.object({
    type: z.literal('table'),
    title: z.string().optional(),
    columns: z.array(z.object({ key: z.string(), label: z.string(), format: valueFormatSchema })),
    rows: z.array(rowSchema),
    totalRows: z.number().int(),
  }),
  z.object({
    type: z.literal('note'),
    text: z.string(),
    tone: z.enum(['info', 'warning', 'success']),
  }),
]);
export type AiBlock = z.infer<typeof blockSchema>;

export const balanceSchema = z.object({
  /** Preguntas compradas (license.limits.aiQuestions) */
  bought: z.number().int(),
  used: z.number().int(),
  remaining: z.number().int(),
});
export type AiBalance = z.infer<typeof balanceSchema>;

export const answerSchema = z.object({
  /** Id de la consulta guardada (para repetirla); null si no se guardó */
  queryId: idSchema.nullable(),
  title: z.string(),
  /** Texto del modelo (markdown sencillo); vacío al repetir una consulta reciente */
  summary: z.string(),
  blocks: z.array(blockSchema),
  suggestions: z.array(z.string()),
  queries: z.array(
    z.object({
      id: z.string(),
      purpose: z.string(),
      sql: z.string(),
      rowCount: z.number().int(),
      error: z.string().optional(),
    }),
  ),
  /** ¿Gastó una pregunta del saldo? */
  counted: z.boolean(),
  balance: balanceSchema,
});
export type AiAnswer = z.infer<typeof answerSchema>;

export const usageSchema = balanceSchema.extend({
  /** ¿Hay proveedor y llave en el servidor? */
  configured: z.boolean(),
  /** Costo acumulado en USD (4 decimales); solo con config.restaurant */
  costUsd: z.string().nullable(),
});
export type AiUsage = z.infer<typeof usageSchema>;

export const recentQuerySchema = z.object({
  id: idSchema,
  question: z.string(),
  askedAt: z.string(),
});
export type RecentQuery = z.infer<typeof recentQuerySchema>;

/** Mensaje sin saldo (RF-204); la app agrega el WhatsApp de DENGO */
export const AI_NO_BALANCE_MESSAGE = 'Se acabaron tus preguntas. Pide otro paquete a DENGO.';
/** Con cuántas preguntas o menos se avisa "Te quedan N preguntas" (Docs/10 §9) */
export const AI_LOW_BALANCE = 10;
