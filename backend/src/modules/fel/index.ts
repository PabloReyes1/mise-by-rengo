// Módulo fel: factura electrónica FEL con Digifact, igual que DENGO-POS (Docs/22). Dueño: Deniscito.
// Para billing: createBillInvoice y parseReceiver (dentro del cobro) y app.fel (después del commit:
// certificar, anular al reabrir y el bloque `invoice` del recibo).
import type { ReceiptInvoice } from '@mise/shared/contracts/fel';
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { felRoutes } from './fel.routes.js';
import { setFelDocSecret } from './lib/doc-link.js';
import {
  activeInvoice,
  certifyInvoice,
  felRuntime,
  retryPending,
  toReceiptInvoice,
  voidInvoice,
  type FelRuntime,
} from './fel.service.js';

export {
  createBillInvoice,
  felRuntime,
  parseReceiver,
  type FelRuntime,
  type Receiver,
} from './fel.service.js';

export interface FelApi {
  runtime: FelRuntime;
  /** Certifica una factura; nunca lanza */
  certify: (invoiceId: string, manual?: boolean) => Promise<void>;
  /** Anula la factura vigente de una cuenta (reapertura); nunca lanza */
  voidForBill: (billId: string, reason: string) => Promise<void>;
  /** Factura vigente de la cuenta para el recibo, o null */
  receipt: (billId: string) => Promise<ReceiptInvoice | null>;
}

declare module 'fastify' {
  interface FastifyInstance {
    fel: FelApi;
  }
}

export interface FelModuleOptions {
  /** Variables FEL; por defecto process.env (en pruebas, FEL_PROVIDER=mock) */
  env?: NodeJS.ProcessEnv;
}

const plugin: FastifyPluginCallback<FelModuleOptions> = (app, options, done) => {
  const rt = felRuntime(options.env ?? process.env);
  setFelDocSecret(app.env.JWT_SECRET);
  const { prisma } = app;
  const log = (msg: string) => app.log.warn(`[FEL] ${msg}`);

  // Al certificarse una, la SAT pide mandar enseguida las demás pendientes (4.1)
  let kicking = false;
  const kick = () => {
    if (kicking) return;
    kicking = true;
    setTimeout(() => {
      retryPending(prisma, rt)
        .catch((e: Error) => log(`error en reintento: ${e.message}`))
        .finally(() => (kicking = false));
    }, 2000).unref();
  };

  const api: FelApi = {
    runtime: rt,
    async certify(invoiceId, manual = false) {
      await certifyInvoice(prisma, rt, invoiceId, { manual, onCertified: kick }).catch((e: Error) =>
        log(`no se pudo certificar ${invoiceId}: ${e.message}`),
      );
    },
    async voidForBill(billId, reason) {
      const inv = await activeInvoice(prisma, billId);
      if (!inv) return;
      const r = await voidInvoice(prisma, rt, inv.id, reason).catch((e: Error) => ({
        ok: false,
        error: e.message,
      }));
      if (!r.ok) log(`no se pudo anular la factura ${inv.internalRef}: ${r.error ?? ''}`);
    },
    async receipt(billId) {
      const inv = await prisma.invoice.findFirst({
        where: { billId, docType: { not: 'NCRE' } },
        orderBy: { createdAt: 'desc' },
      });
      return inv ? toReceiptInvoice(rt, inv) : null;
    },
  };
  app.decorate('fel', api);

  // Reintentos en segundo plano (RF-283)
  if (rt.provider && rt.cfg.retryMinutes > 0) {
    const timer = setInterval(() => {
      retryPending(prisma, rt).catch((e: Error) => log(`error en reintento: ${e.message}`));
    }, rt.cfg.retryMinutes * 60_000);
    timer.unref();
    app.addHook('onClose', (_app, next) => {
      clearInterval(timer);
      next();
    });
  }

  void app.register(felRoutes(rt, (id, manual) => api.certify(id, manual)));
  done();
};

// fastify-plugin: app.fel queda visible para billing
export const felModule = fp(plugin, { name: 'fel' });
