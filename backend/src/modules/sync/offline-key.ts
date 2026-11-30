// Llave de los QR entre dispositivos (Docs/09 §6.5). Hecho por Deniscito (doc 17 §3.1).
// No se guarda: se deriva de JWT_SECRET, la sucursal y su versión. Dar de baja un dispositivo sube
// la versión (auth.service, revokeDevice) y el dispositivo dado de baja ya no puede pedirla.
import { offlineKeysResponseSchema } from '@mise/shared/contracts/sync';
import { createHmac } from 'node:crypto';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toApiId, toDbId } from '../../core/ids.js';

/** La versión viaja en 1 byte del QR: 1 … 255 y vuelve a empezar. */
const wire = (v: number) => ((v - 1) % 255) + 1;

export function offlineKey(secret: string, branchId: string, version: number) {
  const key = createHmac('sha256', secret)
    .update(`mise-offline-qr:${branchId}:${version}`)
    .digest('base64');
  return { version: wire(version), key };
}

export const offlineKeyRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  app.get(
    '/api/sync/offline-key',
    { preHandler: authenticate, schema: { response: { 200: offlineKeysResponseSchema } } },
    async (req) => {
      const device = await app.prisma.device.findUnique({
        where: { id: toDbId(req.auth!.deviceId) },
        select: { branch: { select: { id: true, offlineKeyVersion: true } } },
      });
      if (!device) throw new AppError('NOT_FOUND', 'El dispositivo no existe');
      const { id, offlineKeyVersion: v } = device.branch;
      const secret = app.env.JWT_SECRET;
      // La actual y la anterior: un QR hecho justo antes de cambiar la llave sigue valiendo
      const keys = [offlineKey(secret, id, v)];
      if (v > 1) keys.push(offlineKey(secret, id, v - 1));
      return { branchId: toApiId(id), keys };
    },
  );
  done();
};
