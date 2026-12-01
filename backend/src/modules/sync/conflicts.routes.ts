// Rutas de conflictos (Docs/08: /api/sync/conflicts) y de copias por QR sin original (Docs/09 §6.5).
import { idSchema } from '@mise/shared/contracts/common';
import {
  conflictCountResponseSchema,
  conflictsResponseSchema,
  connectivityLogsRequestSchema,
  listConflictsQuerySchema,
  qrOrphanRequestSchema,
  resolveConflictRequestSchema,
} from '@mise/shared/contracts/sync';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toDbId } from '../../core/ids.js';
import { authorize } from '../auth/index.js';
import { countOpenConflicts, createConflict, listConflicts, resolveConflict } from './conflicts.js';

export const conflictRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  const { prisma } = app;
  // La sucursal de la petición (como floor.requestBranchId; aquí sin importar floor, que usa sync)
  const branch = async (req: FastifyRequest) => {
    const auth = req.auth!;
    if (auth.branchId) return toDbId(auth.branchId);
    const device = await prisma.device.findUnique({
      where: { id: toDbId(auth.deviceId) },
      select: { branchId: true },
    });
    if (!device) throw new AppError('UNAUTHENTICATED', 'Dispositivo no registrado');
    return device.branchId;
  };
  const manage = [authenticate, authorize('sync.resolve_conflicts')];

  app.get(
    '/api/sync/conflicts',
    {
      preHandler: manage,
      schema: { querystring: listConflictsQuerySchema, response: { 200: conflictsResponseSchema } },
    },
    async (req) => listConflicts(prisma, await branch(req), req.query.status),
  );

  app.get(
    '/api/sync/conflicts/count',
    { preHandler: authenticate, schema: { response: { 200: conflictCountResponseSchema } } },
    async (req) => ({ open: await countOpenConflicts(prisma, await branch(req)) }),
  );

  app.post(
    '/api/sync/conflicts/:id/resolve',
    {
      preHandler: manage,
      schema: { params: z.object({ id: idSchema }), body: resolveConflictRequestSchema },
    },
    async (req, reply) => {
      await resolveConflict(prisma, await branch(req), req.params.id, req.body, {
        userId: req.auth!.userId,
        deviceId: req.auth!.deviceId,
        ip: req.ip,
      });
      return reply.status(204).send();
    },
  );

  // Copia por QR cuyo original no llegó en 24 h: queda para el gerente. Si el original ya llegó,
  // responde `arrived` y el dispositivo borra la copia.
  app.post(
    '/api/sync/qr-orphans',
    {
      preHandler: authenticate,
      schema: {
        body: qrOrphanRequestSchema,
        response: { 200: z.object({ arrived: z.boolean(), created: z.boolean() }) },
      },
    },
    async (req) => {
      const branchId = await branch(req);
      const { payload } = req.body;
      if (toDbId(payload.branchId) !== branchId)
        throw new AppError('VALIDATION_ERROR', 'La copia es de otra sucursal');
      const id = payload.kind === 'K' ? payload.order.id : payload.bill.id;
      const arrived =
        payload.kind === 'K'
          ? (await prisma.order.count({ where: { id: toDbId(id) } })) > 0
          : (await prisma.bill.count({ where: { id: toDbId(id) } })) > 0;
      if (arrived) return { arrived: true, created: false };
      const created = await createConflict(prisma, {
        branchId,
        type: 'QR_SIN_ORIGEN',
        entities:
          payload.kind === 'K'
            ? { orderId: id, occupancyId: payload.order.occupancyId }
            : { billId: id, occupancyId: payload.bill.occupancyId },
        detail: {
          kind: payload.kind,
          folio: (payload.kind === 'K' ? payload.order.tempFolio : payload.bill.tempFolio) ?? '—',
          where: payload.kind === 'K' ? (payload.order.table ?? 'Para llevar') : payload.bill.where,
          fromDeviceId: payload.deviceId,
          copy: payload,
        },
        deviceId: req.auth!.deviceId,
        dedupeKey: `qr-orphan:${id}`,
      });
      return { arrived: false, created };
    },
  );

  // Cortes de conexión del dispositivo (Docs/09 §12): reenviar los mismos no duplica
  app.post(
    '/api/sync/connectivity-logs',
    {
      preHandler: authenticate,
      schema: {
        body: connectivityLogsRequestSchema,
        response: { 200: z.object({ saved: z.int() }) },
      },
    },
    async (req) => {
      const branchId = await branch(req);
      const deviceId = toDbId(req.auth!.deviceId);
      const rows = req.body.logs
        .map((l) => ({ ...l, from: new Date(l.offlineFrom), to: new Date(l.offlineTo) }))
        .filter((l) => l.to >= l.from);
      const { count } = await prisma.connectivityLog.createMany({
        data: rows.map((l) => ({
          id: toDbId(l.id),
          deviceId,
          branchId,
          offlineFrom: l.from,
          offlineTo: l.to,
          durationS: Math.round((l.to.getTime() - l.from.getTime()) / 1000),
          pendingOpsMax: l.pendingOpsMax,
          networkType: l.networkType,
        })),
        skipDuplicates: true,
      });
      return { saved: count };
    },
  );

  done();
};
