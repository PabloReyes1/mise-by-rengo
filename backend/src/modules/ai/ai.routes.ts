// Rutas del asistente de IA (Docs/08 §2.12, Docs/10). Dueño: Deniscito.
//   POST /api/ai/ask                pregunta (gasta saldo solo si responde con datos)
//   GET  /api/ai/usage              compradas / usadas / restantes (+ costo para config.restaurant)
//   GET  /api/ai/queries            consultas recientes del usuario
//   POST /api/ai/queries/:id/run    repetir con datos de hoy, sin modelo ni saldo
import {
  answerSchema,
  askRequestSchema,
  recentQuerySchema,
  usageSchema,
  type AiAnswer,
} from '@mise/shared/contracts/ai';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toApiId, toDbId } from '../../core/ids.js';
import { requireModule } from '../config/index.js';
import { resolveBranches } from '../reports/index.js';
import { runAnalyst, type QueryLog } from './analyst.js';
import {
  assertBalance,
  questionLimiter,
  readBalance,
  recordQuery,
  type SavedQuery,
} from './ai.service.js';
import { LlmError, emptyUsage, type LlmProvider } from './provider.js';
import { rebuildBlocks } from './report.js';
import { runScopedQuery, type QueryResult } from './runner.js';

export interface AiRoutesOptions {
  /** null = asistente sin configurar */
  provider: LlmProvider | null;
  /** Conexión del rol _ro (o la normal en desarrollo) */
  readDb: PrismaClient;
  maxTokens: number;
}

const NOT_CONFIGURED = 'El asistente no está configurado en este servidor. Avísale a DENGO.';

/** ai.chat y reports.view (Docs/10 §4) */
function assertCanAsk(req: FastifyRequest) {
  const p = req.auth!.permissions;
  if (!p.includes('ai.chat') || !p.includes('reports.view'))
    throw new AppError('FORBIDDEN', 'Tu usuario no puede usar el asistente');
}

const toAnswerQueries = (queries: QueryLog[]) =>
  queries.map(({ id, purpose, sql, rowCount, error }) => ({
    id,
    purpose,
    sql,
    rowCount,
    ...(error ? { error } : {}),
  }));

export function aiRoutes(options: AiRoutesOptions): FastifyPluginCallbackZod {
  return (app, _opts, done) => {
    const { prisma } = app;
    const { provider, readDb } = options;
    const plan = requireModule(prisma, 'ai');
    const limit = questionLimiter();

    async function today(branches: string[]): Promise<string> {
      const [row] = await prisma.$queryRaw<{ d: Date }[]>`
        SELECT semantic.business_date(now(), ${branches[0] ?? null}::uuid) AS d`;
      return row!.d.toISOString().slice(0, 10);
    }

    app.post(
      '/api/ai/ask',
      {
        preHandler: [authenticate, plan],
        schema: { body: askRequestSchema, response: { 200: answerSchema } },
      },
      async (req): Promise<AiAnswer> => {
        assertCanAsk(req);
        // Sin saldo no se llama al modelo (RF-204)
        await assertBalance(prisma);
        if (!provider)
          throw new AppError('AI_UNAVAILABLE', NOT_CONFIGURED, { reason: 'NOT_CONFIGURED' });
        const userId = req.auth!.userId;
        limit(userId);

        const { question, branchId, history = [] } = req.body;
        const branches = await resolveBranches(prisma, req, branchId);
        const financial = req.auth!.permissions.includes('reports.financial');
        const [branchRows, user, hoy] = await Promise.all([
          prisma.branch.findMany({
            where: { id: { in: branches } },
            select: { name: true },
            orderBy: { name: 'asc' },
          }),
          prisma.user.findUnique({ where: { id: toDbId(userId) }, select: { fullName: true } }),
          today(branches),
        ]);

        const usage = emptyUsage();
        const startedAt = Date.now();
        const record = (
          result: Pick<Awaited<ReturnType<typeof runAnalyst>>, 'status' | 'queries'> & {
            rowsReturned: number;
            saved: SavedQuery | null;
          },
        ) =>
          recordQuery(prisma, {
            userId: toDbId(userId),
            branches,
            question,
            status: result.status,
            saved: result.saved,
            queries: result.queries,
            rowsReturned: result.rowsReturned,
            model: provider.model,
            usage,
            latencyMs: Date.now() - startedAt,
          });

        let result;
        try {
          result = await runAnalyst({
            provider,
            question,
            history,
            ctx: {
              today: hoy,
              userName: user?.fullName ?? 'usuario',
              branchNames: branchRows.map((b) => b.name),
              financial,
            },
            query: (sql) => runScopedQuery(readDb, sql, { branches, financial }),
            maxTokens: options.maxTokens,
            usage,
          });
        } catch (error) {
          // Falló el proveedor o algo inesperado: se registra (tokens y costo) y no gasta saldo
          await record({ status: 'ERROR', queries: [], rowsReturned: 0, saved: null }).catch(
            () => undefined,
          );
          if (error instanceof LlmError) {
            req.log.warn({ kind: error.kind }, '[AI] el proveedor falló');
            throw new AppError('AI_UNAVAILABLE', error.message, { reason: 'PROVIDER_ERROR' });
          }
          throw error;
        }

        const saved: SavedQuery | null =
          result.status === 'OK'
            ? {
                title: result.report.title,
                ...(branchId ? { branchId } : {}),
                queries: result.queries
                  .filter((q) => !q.error)
                  .map(({ id, purpose, sql }) => ({ id, purpose, sql })),
                blocks: result.spec,
              }
            : null;
        const id = await record({ ...result, saved });
        return {
          queryId: result.status === 'OK' ? toApiId(id) : null,
          ...result.report,
          queries: toAnswerQueries(result.queries),
          counted: result.status === 'OK',
          balance: await readBalance(prisma),
        };
      },
    );

    app.get(
      '/api/ai/usage',
      { preHandler: [authenticate], schema: { response: { 200: usageSchema } } },
      async (req) => {
        const p = req.auth!.permissions;
        const admin = p.includes('config.restaurant');
        if (!admin && !p.includes('ai.chat'))
          throw new AppError('FORBIDDEN', 'Tu usuario no puede ver el uso del asistente');
        const balance = await readBalance(prisma);
        let costUsd: string | null = null;
        if (admin) {
          const sum = await prisma.aiQuery.aggregate({ _sum: { costUsd: true } });
          costUsd = (sum._sum.costUsd ?? 0).toString();
          costUsd = Number(costUsd).toFixed(4);
        }
        return { ...balance, configured: provider !== null, costUsd };
      },
    );

    app.get(
      '/api/ai/queries',
      {
        preHandler: [authenticate, plan],
        schema: { response: { 200: z.array(recentQuerySchema) } },
      },
      async (req) => {
        assertCanAsk(req);
        const rows = await prisma.aiQuery.findMany({
          where: { userId: toDbId(req.auth!.userId), status: 'OK', question: { not: '' } },
          orderBy: { askedAt: 'desc' },
          take: 20,
          select: { id: true, question: true, askedAt: true },
        });
        return rows.map((r) => ({
          id: toApiId(r.id),
          question: r.question,
          askedAt: r.askedAt.toISOString(),
        }));
      },
    );

    app.post(
      '/api/ai/queries/:id/run',
      {
        preHandler: [authenticate, plan],
        schema: { params: z.object({ id: z.string() }), response: { 200: answerSchema } },
      },
      async (req): Promise<AiAnswer> => {
        assertCanAsk(req);
        let dbId: string;
        try {
          dbId = toDbId(req.params.id);
        } catch {
          throw new AppError('NOT_FOUND', 'Esa consulta no existe');
        }
        const row = await prisma.aiQuery.findFirst({
          where: { id: dbId, userId: toDbId(req.auth!.userId), status: 'OK' },
        });
        const saved = row?.semanticQuery as SavedQuery | null | undefined;
        if (!row || !saved) throw new AppError('NOT_FOUND', 'Esa consulta no existe');

        // Permisos y sucursales de hoy, no los de cuando se preguntó
        const branches = await resolveBranches(prisma, req, saved.branchId);
        const financial = req.auth!.permissions.includes('reports.financial');
        const results = new Map<string, QueryResult>();
        const queries: QueryLog[] = [];
        for (const q of saved.queries) {
          try {
            const res = await runScopedQuery(readDb, q.sql, { branches, financial });
            results.set(q.id, res);
            queries.push({ ...q, rowCount: res.rowCount });
          } catch (error) {
            queries.push({
              ...q,
              rowCount: 0,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        return {
          queryId: req.params.id,
          title: saved.title,
          summary: '',
          blocks: rebuildBlocks(saved.blocks, results),
          suggestions: [],
          queries: toAnswerQueries(queries),
          counted: false,
          balance: await readBalance(prisma),
        };
      },
    );

    done();
  };
}
