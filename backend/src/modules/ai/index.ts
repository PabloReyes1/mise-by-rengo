// Módulo ai: asistente de IA para reportes (Docs/10). Dueño: Deniscito.
// El SQL del modelo corre con el rol de solo lectura (DATABASE_URL_RO); sin él (desarrollo) usa la
// conexión normal, siempre en una transacción de solo lectura (Docs/10 §3).
import type { FastifyPluginCallback } from 'fastify';
import { createPrisma } from '../../core/db.js';
import { aiRoutes } from './ai.routes.js';
import { providerFromEnv, type LlmProvider } from './provider.js';

export type { LlmProvider, LlmReply, LlmRequest } from './provider.js';

export interface AiModuleOptions {
  /** Proveedor fijo (pruebas); undefined = según el .env, null = sin configurar */
  provider?: LlmProvider | null;
}

export const aiModule: FastifyPluginCallback<AiModuleOptions> = (app, options, done) => {
  const provider = options.provider === undefined ? providerFromEnv(app.env) : options.provider;
  let readDb = app.prisma;
  if (app.env.DATABASE_URL_RO) {
    const ro = createPrisma(app.env.DATABASE_URL_RO);
    readDb = ro;
    app.addHook('onClose', async () => {
      await ro.$disconnect();
    });
  } else if (provider) {
    app.log.warn(
      '[AI] Sin DATABASE_URL_RO: el asistente consulta con la conexión normal (solo lectura)',
    );
  }
  void app.register(aiRoutes({ provider, readDb, maxTokens: app.env.AI_MAX_TOKENS }));
  done();
};
