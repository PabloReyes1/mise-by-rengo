// sync/push y sync/pull (Docs/09 §4.2 reglas 4 y 7, Docs/08 §3.3). Dueño: Pablito; hecho por
// Deniscito (doc 17 §3.1).
//
// push: cada acción del lote es la misma petición REST que la outbox haría sola. Se aplica por dentro
// (app.inject) con la sesión de quien envía y su Idempotency-Key, así valen las mismas reglas,
// permisos, 🔑 e idempotencia que por la ruta suelta. Va en orden y se detiene en la primera falla
// pasajera: lo que sigue vuelve como NO_PROCESADA para que el dispositivo lo reintente en orden.
import {
  syncPullQuerySchema,
  syncPullResponseSchema,
  syncPushRequestSchema,
  syncPushResponseSchema,
  type SyncOpResult,
  type SyncPushResult,
} from '@mise/shared/contracts/sync';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toApiId, toDbId } from '../../core/ids.js';
import type { RealtimeRoom } from '@mise/shared/contracts/realtime';
import { missedEvents } from '../realtime/index.js';

/** Fallas pasajeras: el dispositivo reintenta con la misma clave (igual que la outbox, Docs/09 §4.2.1). */
const RETRY_STATUS = new Set([401, 402, 408, 426, 429]);
/** Con estado pasajero, pero son rechazo de negocio (SC-45). */
const REJECT_CODES = new Set(['PIN_INVALID']);
/** Cabeceras de la sesión que se pasan a cada acción. */
const FORWARD = ['authorization', 'x-device-id', 'x-device-token', 'x-branch-id', 'x-app-version'];

/** Lo que no entra por el lote: abrir turno es solo en línea (PA-042), y nada de sesión ni sync. */
function notAllowed(method: string, path: string): string | null {
  if (method === 'POST' && path === '/shifts') return 'Abrir turno solo se puede en línea';
  if (path.startsWith('/auth/') || path.startsWith('/sync/')) return 'Esta acción no va por lote';
  return null;
}

function classify(statusCode: number, body: unknown, replay: boolean): SyncOpResult {
  if (statusCode >= 200 && statusCode < 300) return replay ? 'DUPLICADA' : 'APLICADA';
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  if (typeof code === 'string' && REJECT_CODES.has(code)) return 'RECHAZADA';
  if (RETRY_STATUS.has(statusCode) || statusCode >= 500) return 'REINTENTAR';
  return replay ? 'DUPLICADA' : 'RECHAZADA';
}

function parse(payload: string): unknown {
  if (payload === '') return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

export const pushRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  app.post(
    '/api/sync/push',
    {
      preHandler: authenticate,
      schema: { body: syncPushRequestSchema, response: { 200: syncPushResponseSchema } },
    },
    async (req) => {
      const headers: Record<string, string> = {};
      for (const name of FORWARD) {
        const value = req.headers[name];
        if (typeof value === 'string') headers[name] = value;
      }
      const results: SyncPushResult[] = [];
      let stopped = false;
      const rejectedEntities = new Set<string>();
      for (const op of req.body.operations) {
        if (stopped) {
          results.push({
            idempotencyKey: op.idempotencyKey,
            result: 'NO_PROCESADA',
            statusCode: 0,
            body: null,
          });
          continue;
        }
        if (op.entityId && rejectedEntities.has(op.entityId)) {
          results.push({
            idempotencyKey: op.idempotencyKey,
            result: 'RECHAZADA',
            statusCode: 409,
            body: {
              error: {
                code: 'DEPENDENCY_REJECTED',
                message: 'No se envió porque una acción anterior sobre lo mismo fue rechazada',
              },
            },
          });
          continue;
        }
        const blocked = notAllowed(op.method, op.path);
        if (blocked) {
          results.push({
            idempotencyKey: op.idempotencyKey,
            result: 'RECHAZADA',
            statusCode: 400,
            body: { error: { code: 'VALIDATION_ERROR', message: blocked } },
          });
          if (op.entityId) rejectedEntities.add(op.entityId);
          continue;
        }
        const res = await app.inject({
          method: op.method,
          url: `/api${op.path}`,
          headers: {
            ...headers,
            'idempotency-key': op.idempotencyKey,
            ...(op.body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(op.body === undefined ? {} : { payload: JSON.stringify(op.body) }),
        });
        const body = parse(res.payload);
        const result = classify(res.statusCode, body, res.headers['idempotent-replay'] === 'true');
        results.push({
          idempotencyKey: op.idempotencyKey,
          result,
          statusCode: res.statusCode,
          body,
        });
        if (result === 'REINTENTAR') stopped = true;
        if (result === 'RECHAZADA' && op.entityId) rejectedEntities.add(op.entityId);
      }
      return { results };
    },
  );

  app.get(
    '/api/sync/pull',
    {
      preHandler: authenticate,
      schema: { querystring: syncPullQuerySchema, response: { 200: syncPullResponseSchema } },
    },
    async (req) => {
      const device = await app.prisma.device.findUnique({
        where: { id: toDbId(req.auth!.deviceId) },
        select: { branchId: true, type: true },
      });
      if (!device) throw new AppError('NOT_FOUND', 'El dispositivo no existe');
      // Las mismas salas que el socket (realtime/index.ts)
      const rooms: RealtimeRoom[] = [
        'branch',
        `user:${req.auth!.userId}`,
        `device:${req.auth!.deviceId}`,
      ];
      if (device.type === 'KDS') rooms.push('kds');
      if (device.type === 'CASH') rooms.push('cash');
      const sinceSeq = req.query.sinceSeq;
      const missed = await missedEvents(app.prisma, {
        branchId: toApiId(device.branchId),
        lastSeq: sinceSeq,
        memberRooms: rooms,
      });
      if (missed.resync) {
        const { _max } = await app.prisma.realtimeEvent.aggregate({ _max: { seq: true } });
        return { resync: true, lastSeq: Number(_max.seq ?? 0), events: [] };
      }
      const lastSeq = missed.events.reduce((m, e) => Math.max(m, e.seq), sinceSeq);
      return { resync: false, lastSeq, events: missed.events };
    },
  );
  done();
};
