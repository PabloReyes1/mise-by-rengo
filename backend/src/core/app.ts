// Arma la aplicación Fastify. Lo usan server.ts (producción) y las pruebas (con app.inject).
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type RouteOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { PrismaClient } from '../generated/prisma/client.js';
import { aiModule, type LlmProvider } from '../modules/ai/index.js';
import { authModule } from '../modules/auth/index.js';
import { billingModule } from '../modules/billing/index.js';
import { cashModule } from '../modules/cash/index.js';
import { catalogModule } from '../modules/catalog/index.js';
import { configModule } from '../modules/config/index.js';
import { felModule } from '../modules/fel/index.js';
import { floorModule } from '../modules/floor/index.js';
import { kitchenModule } from '../modules/kitchen/index.js';
import { ordersModule } from '../modules/orders/index.js';
import { realtimeModule } from '../modules/realtime/index.js';
import { recipesModule } from '../modules/recipes/index.js';
import { reportsModule } from '../modules/reports/index.js';
import { syncModule } from '../modules/sync/index.js';
import { systemModule } from '../modules/system/index.js';
import type { Env } from './env.js';
import { AppError, registerErrorHandlers } from './errors.js';
import { loggerOptions } from './logger.js';

declare module 'fastify' {
  interface FastifyInstance {
    env: Env;
    prisma: PrismaClient;
    rateLimits: RateLimits;
  }
}

/** La base debe responder en 2 s; si no, /api/health dice degraded (Docs/08 §2.1). */
const DB_TIMEOUT_MS = 2000;

/** Intentos por minuto e IP en las rutas públicas sensibles (SC-09). */
export interface RateLimits {
  loginPerMinute: number;
}
const DEFAULT_RATE_LIMITS: RateLimits = { loginPerMinute: 30 };

/** Fotos de productos: hasta 10 MB antes de redimensionar (Docs/06 §3.1) */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function createInstance(env: Env) {
  return Fastify({
    logger: loggerOptions(env),
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();
}

export type App = ReturnType<typeof createInstance>;

export interface BuildAppOptions {
  env: Env;
  checkDb: () => Promise<unknown>;
  dbTimeoutMs?: number;
  /** Con la base se registran los módulos de negocio; sin ella, solo system (pruebas del core) */
  prisma?: PrismaClient;
  rateLimits?: Partial<RateLimits>;
  /** Caché de la licencia en ms (por defecto 30 s; 0 en pruebas) */
  licenseCacheMs?: number;
  /** Variables de FEL (Docs/22 §3); por defecto process.env. En pruebas: FEL_PROVIDER=mock */
  felEnv?: NodeJS.ProcessEnv;
  /** Proveedor del asistente de IA (Docs/10 §2.1); por defecto el del .env. En pruebas, uno falso */
  aiProvider?: LlmProvider | null;
  /** Rutas adicionales (pruebas) */
  register?: (app: App) => void | Promise<void>;
  /** Ve cada ruta al registrarse (pruebas de seguridad, PR-403) */
  onRoute?: (route: RouteOptions) => void;
}

export async function buildApp(options: BuildAppOptions): Promise<App> {
  const app = createInstance(options.env);

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('env', options.env);
  app.decorate('rateLimits', { ...DEFAULT_RATE_LIMITS, ...options.rateLimits });
  app.decorateRequest('auth', null);
  app.decorateRequest('authorizedBy', null);
  registerErrorHandlers(app);
  if (options.onRoute) app.addHook('onRoute', options.onRoute);

  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () =>
      new AppError('RATE_LIMITED', 'Demasiados intentos. Espera un minuto y vuelve a intentar.'),
  });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  await app.register(systemModule, {
    checkDb: options.checkDb,
    dbTimeoutMs: options.dbTimeoutMs ?? DB_TIMEOUT_MS,
  });

  if (options.prisma) {
    app.decorate('prisma', options.prisma);
    await app.register(configModule, { licenseCacheMs: options.licenseCacheMs ?? 30_000 });
    // Idempotency-Key para todas las acciones (módulo sync, Pablito)
    await app.register(syncModule);
    await app.register(authModule);
    // Tiempo real (Socket.IO): app.realtime.publish para los demás módulos
    await app.register(realtimeModule);
    await app.register(catalogModule);
    await app.register(floorModule);
    await app.register(ordersModule);
    await app.register(kitchenModule);
    // FEL antes que billing: el cobro usa app.fel (Docs/22)
    await app.register(felModule, { env: options.felEnv ?? process.env });
    await app.register(billingModule);
    await app.register(cashModule);
    await app.register(recipesModule);
    await app.register(reportsModule);
    await app.register(aiModule, { provider: options.aiProvider });
  }

  await options.register?.(app);
  return app;
}
