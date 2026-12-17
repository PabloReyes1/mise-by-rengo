// Saldo prepagado, registro en ai_queries y repetir consultas (Docs/10 §7 y §8).
import { AI_NO_BALANCE_MESSAGE, type AiBalance } from '@mise/shared/contracts/ai';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../core/errors.js';
import { newDbId } from '../../core/ids.js';
import { planLimit, readPlan } from '../config/index.js';
import type { AnalystStatus, QueryLog } from './analyst.js';
import { costUsd } from './pricing.js';
import type { LlmUsage } from './provider.js';
import type { BlockSpec } from './report.js';

/** Saldo = preguntas compradas (licencia) − preguntas que gastaron (RF-204, RF-259). */
export async function readBalance(db: PrismaClient): Promise<AiBalance> {
  const { limits } = await readPlan(db);
  const bought = planLimit(limits, 'aiQuestions') ?? 0;
  const used = await db.aiQuery.count({ where: { counted: true } });
  return { bought, used, remaining: Math.max(0, bought - used) };
}

/** Falla con AI_QUOTA_EXCEEDED sin saldo; se revisa antes de llamar al modelo. */
export async function assertBalance(db: PrismaClient): Promise<AiBalance> {
  const balance = await readBalance(db);
  if (balance.remaining <= 0)
    throw new AppError('AI_QUOTA_EXCEEDED', AI_NO_BALANCE_MESSAGE, {
      bought: balance.bought,
      used: balance.used,
    });
  return balance;
}

/** Lo que se guarda para repetir una consulta: sin resumen ni cifras (PA-032). */
export interface SavedQuery {
  title: string;
  /** Sucursal pedida (id de la API), para repetir con el mismo alcance */
  branchId?: string;
  queries: { id: string; purpose: string; sql: string }[];
  blocks: BlockSpec[];
}

const RETENTION_MONTHS = 12;

export async function recordQuery(
  db: PrismaClient,
  data: {
    userId: string;
    branches: string[];
    question: string;
    status: AnalystStatus;
    saved: SavedQuery | null;
    queries: QueryLog[];
    rowsReturned: number;
    model: string;
    usage: LlmUsage;
    latencyMs: number;
  },
): Promise<string> {
  // Retención (SC-87): la pregunta y la consulta se vacían; la fila queda para el saldo
  const limit = new Date();
  limit.setUTCMonth(limit.getUTCMonth() - RETENTION_MONTHS);
  await db.aiQuery.updateMany({
    where: { askedAt: { lt: limit }, question: { not: '' } },
    data: { question: '', semanticQuery: Prisma.DbNull },
  });

  const id = newDbId();
  const cost = costUsd(data.model, data.usage);
  await db.aiQuery.create({
    data: {
      id,
      userId: data.userId,
      branchScope: data.branches,
      question: data.question.slice(0, 300),
      semanticQuery: data.saved ? (data.saved as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      rowsReturned: data.rowsReturned,
      model: data.model.slice(0, 80),
      tokensIn: data.usage.inputTokens,
      tokensOut: data.usage.outputTokens,
      cacheReadTokens: data.usage.cacheReadTokens,
      cacheWriteTokens: data.usage.cacheWriteTokens,
      costUsd: cost === null ? null : new Prisma.Decimal(cost.toFixed(6)),
      latencyMs: data.latencyMs,
      status: data.status,
      counted: data.status === 'OK',
    },
  });
  return id;
}

/** Freno simple por usuario: 10 preguntas por minuto (Docs/08 §2.12). */
export function questionLimiter(max = 10, windowMs = 60_000) {
  const hits = new Map<string, number[]>();
  return (userId: string) => {
    const now = Date.now();
    const recent = (hits.get(userId) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max)
      throw new AppError('RATE_LIMITED', 'Hiciste muchas preguntas seguidas. Espera un minuto.');
    recent.push(now);
    hits.set(userId, recent);
  };
}
