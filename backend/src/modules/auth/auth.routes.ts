// Rutas de auth (Docs/08 §2.2).
import {
  DEVICE_TOKEN_HEADER,
  deviceUsersQuerySchema,
  deviceUsersResponseSchema,
  loginRequestSchema,
  loginResponseSchema,
  pinCacheResponseSchema,
  pinLoginRequestSchema,
  refreshRequestSchema,
  sessionResponseSchema,
  adminDeviceSchema,
  devicesResponseSchema,
  renameDeviceRequestSchema,
} from '@mise/shared/contracts/auth';
import { idSchema } from '@mise/shared/contracts/common';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { authorize } from './authorize.js';
import { listDevices, renameDevice } from './devices.service.js';
import {
  authenticateDevice,
  deviceUsers,
  loginWithPassword,
  loginWithPin,
  logout,
  pinCache,
  refreshSession,
  revokeDevice,
  type LoginClient,
} from './auth.service.js';

function header(req: FastifyRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Equipo que se presenta al entrar (puede no tener ninguno todavía, SC-74) */
function loginClient(req: FastifyRequest): LoginClient {
  return {
    deviceId: header(req, 'x-device-id'),
    deviceToken: header(req, DEVICE_TOKEN_HEADER),
    branchId: header(req, 'x-branch-id'),
    platform: header(req, 'user-agent') ?? '',
  };
}

function device(req: FastifyRequest) {
  return authenticateDevice(
    req.server.prisma,
    header(req, 'x-device-id'),
    header(req, DEVICE_TOKEN_HEADER),
  );
}

export const authRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  const { prisma, env, rateLimits } = app;
  const loginLimit = { rateLimit: { max: rateLimits.loginPerMinute, timeWindow: '1 minute' } };

  app.delete(
    '/api/devices/:id',
    {
      preHandler: [authenticate, authorize('config.devices')],
      schema: { params: z.object({ id: idSchema }) },
    },
    async (req, reply) => {
      // Revocar el propio dispositivo lo dejaría fuera a media acción: se hace desde otro (SC-65)
      if (req.params.id === req.auth!.deviceId)
        throw new AppError('VALIDATION_ERROR', 'No puedes revocar el dispositivo que estás usando');
      await revokeDevice(prisma, req.params.id, { userId: req.auth!.userId, ip: req.ip });
      return reply.status(204).send();
    },
  );

  // Lista y nombre de los dispositivos de la sucursal (H3 #21)
  app.get(
    '/api/devices',
    {
      preHandler: [authenticate, authorize('config.devices')],
      schema: { response: { 200: devicesResponseSchema } },
    },
    (req) => listDevices(prisma, req.auth!.deviceId),
  );

  app.put(
    '/api/devices/:id',
    {
      preHandler: [authenticate, authorize('config.devices')],
      schema: {
        params: z.object({ id: idSchema }),
        body: renameDeviceRequestSchema,
        response: { 200: adminDeviceSchema },
      },
    },
    (req) =>
      renameDevice(prisma, req.params.id, req.body.name, {
        userId: req.auth!.userId,
        deviceId: req.auth!.deviceId,
        ip: req.ip,
      }),
  );

  app.post(
    '/api/auth/login',
    {
      config: loginLimit,
      schema: { body: loginRequestSchema, response: { 200: loginResponseSchema } },
    },
    (req) => loginWithPassword(prisma, env, loginClient(req), req.body, { ip: req.ip }),
  );

  app.post(
    '/api/auth/pin',
    {
      config: loginLimit,
      schema: { body: pinLoginRequestSchema, response: { 200: loginResponseSchema } },
    },
    (req) => loginWithPin(prisma, env, loginClient(req), req.body, { ip: req.ip }),
  );

  app.get(
    '/api/auth/device-users',
    {
      schema: { querystring: deviceUsersQuerySchema, response: { 200: deviceUsersResponseSchema } },
    },
    async (req) => deviceUsers(prisma, await device(req), req.query.permission),
  );

  // 🔑 sin conexión (Docs/09 §7): la caja guarda los hash de PIN para validar localmente
  app.get(
    '/api/auth/pin-cache',
    { preHandler: [authenticate], schema: { response: { 200: pinCacheResponseSchema } } },
    async (req) => pinCache(prisma, await device(req)),
  );

  app.post(
    '/api/auth/refresh',
    {
      config: loginLimit,
      schema: { body: refreshRequestSchema, response: { 200: sessionResponseSchema } },
    },
    (req) => refreshSession(prisma, env, req.body.refreshToken),
  );

  app.post(
    '/api/auth/logout',
    { preHandler: [authenticate], schema: { body: refreshRequestSchema } },
    async (req, reply) => {
      await logout(prisma, req.body.refreshToken);
      return reply.status(204).send();
    },
  );

  done();
};
