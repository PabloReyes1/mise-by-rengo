// Rutas de facturación FEL (Docs/22 §6). Dueño: Deniscito.
import { idSchema } from '@mise/shared/contracts/common';
import {
  contingencyNotifiedRequestSchema,
  contingencyPeriodSchema,
  creditNoteRequestSchema,
  felReceiptInfoSchema,
  felStatusSchema,
  invoiceListQuerySchema,
  invoiceRowSchema,
  reissueInvoiceRequestSchema,
  taxIdLookupSchema,
  voidInvoiceRequestSchema,
} from '@mise/shared/contracts/fel';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toDbId } from '../../core/ids.js';
import { recordAudit } from '../audit/index.js';
import { authorize } from '../auth/index.js';
import { requireModule } from '../config/index.js';
import {
  contingencyPeriods,
  createCreditNote,
  invoicePdf,
  listInvoices,
  reissueInvoice,
} from './fel.admin.js';
import { felIssuer, felQuota, receiptInfo, voidInvoice, type FelRuntime } from './fel.service.js';
import { isSmallTaxpayerType } from './lib/config.js';
import { verifyFelDocKey } from './lib/doc-link.js';
import { isValidGtNit, normalizeNit } from './lib/nit.js';

const params = z.object({ id: idSchema });

export function felRoutes(
  rt: FelRuntime,
  certify: (id: string, manual?: boolean) => Promise<unknown>,
): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    const { prisma } = app;
    const plan = requireModule(prisma, 'fel');
    const manage = [authenticate, plan, authorize('fel.manage')];
    const audit = (
      req: { auth: { userId: string; deviceId: string } | null; ip: string },
      action: string,
      entityId: string,
      after: Record<string, unknown>,
    ) =>
      recordAudit(prisma, {
        action,
        entity: 'invoice',
        entityId,
        userId: toDbId(req.auth!.userId),
        deviceId: toDbId(req.auth!.deviceId),
        ip: req.ip,
        after,
      });

    app.get(
      '/api/fel/status',
      { preHandler: manage, schema: { response: { 200: felStatusSchema } } },
      async () => {
        const [me, quota, pending, failed, voidFailed] = await Promise.all([
          felIssuer(rt, prisma),
          felQuota(prisma),
          prisma.invoice.count({ where: { status: 'PENDING' } }),
          prisma.invoice.count({ where: { status: 'FAILED' } }),
          prisma.invoice.count({ where: { status: 'CERTIFIED', voidError: { not: null } } }),
        ]);
        return {
          provider: rt.cfg.provider,
          environment: rt.provider?.environment ?? 'none',
          configured: !!rt.provider,
          issuerNit: me.nit,
          issuerName: me.name,
          docType: rt.cfg.docType,
          afiliacion: isSmallTaxpayerType(rt.cfg.docType) ? 'PEQ' : 'GEN',
          phrases: (await receiptInfo(prisma, rt)).phrases,
          quota,
          pending,
          failed,
          voidFailed,
        };
      },
    );

    app.post('/api/fel/test', { preHandler: manage }, async () => {
      if (!rt.provider)
        return { ok: false, message: 'La facturación no está configurada (FEL_PROVIDER)' };
      const nit = rt.cfg.digifact.nit || '12345678';
      const r = await rt.provider
        .lookupTaxId('NIT', nit, { entityId: rt.cfg.digifact.establishment })
        .catch((e: Error) => ({ found: false, error: e.message }) as const);
      return r.found
        ? {
            ok: true,
            message: `Conexión correcta con el certificador (${rt.provider.environment})`,
          }
        : { ok: false, message: 'El certificador no respondió o el usuario no es válido' };
    });

    app.get(
      '/api/fel/receipt-info',
      { preHandler: [authenticate, plan], schema: { response: { 200: felReceiptInfoSchema } } },
      () => receiptInfo(prisma, rt),
    );

    app.get(
      '/api/fel/tax-id/:kind/:id',
      {
        preHandler: [authenticate, plan, authorize('payment.register')],
        schema: {
          params: z.object({ kind: z.enum(['NIT', 'CUI']), id: z.string().max(20) }),
          response: { 200: taxIdLookupSchema },
        },
      },
      async (req) => {
        const { kind } = req.params;
        const id = normalizeNit(req.params.id);
        const invalid = (message: string) => ({
          valid: false,
          found: false,
          kind,
          taxId: id,
          name: null,
          message,
        });
        if (kind === 'NIT' && !isValidGtNit(id)) return invalid('El NIT no es válido');
        if (kind === 'CUI' && !/^\d{13}$/.test(id)) return invalid('El CUI tiene 13 dígitos');
        if (!rt.provider || kind === 'CUI')
          return { valid: true, found: false, kind, taxId: id, name: null, message: null };
        const r = await rt.provider
          .lookupTaxId(kind, id, { entityId: rt.cfg.digifact.establishment })
          .catch(() => null);
        return {
          valid: true,
          found: !!r?.found,
          kind,
          taxId: id,
          name: r?.name ?? null,
          message: r?.found ? null : 'No se encontró en la SAT; escribe el nombre',
        };
      },
    );

    app.get(
      '/api/fel/invoices',
      {
        preHandler: manage,
        schema: {
          querystring: invoiceListQuerySchema,
          response: { 200: z.array(invoiceRowSchema) },
        },
      },
      (req) => listInvoices(prisma, rt, req.query),
    );

    app.post(
      '/api/fel/invoices/:id/certify',
      { preHandler: manage, schema: { params } },
      async (req) => {
        await certify(toDbId(req.params.id), true);
        const inv = await prisma.invoice.findUnique({ where: { id: toDbId(req.params.id) } });
        return { status: inv?.status ?? 'NONE', error: inv?.error ?? null };
      },
    );

    app.post(
      '/api/fel/invoices/:id/void',
      { preHandler: manage, schema: { params, body: voidInvoiceRequestSchema } },
      async (req) => {
        const r = await voidInvoice(prisma, rt, toDbId(req.params.id), req.body.reason);
        if (!r.ok) throw new AppError('VALIDATION_ERROR', r.error ?? 'No se pudo anular');
        await audit(req, 'fel.void', req.params.id, { reason: req.body.reason });
        return { ok: true };
      },
    );

    app.post(
      '/api/fel/invoices/:id/reissue',
      { preHandler: manage, schema: { params, body: reissueInvoiceRequestSchema } },
      async (req) => {
        const id = await reissueInvoice(
          prisma,
          rt,
          req.params.id,
          req.body,
          toDbId(req.auth!.userId),
        );
        await audit(req, 'fel.reissue', req.params.id, { receiverId: req.body.receiverId });
        await certify(id);
        const inv = await prisma.invoice.findUniqueOrThrow({ where: { id } });
        return { status: inv.status, error: inv.error };
      },
    );

    app.post(
      '/api/fel/invoices/:id/credit-note',
      { preHandler: manage, schema: { params, body: creditNoteRequestSchema } },
      async (req) => {
        const id = await createCreditNote(
          prisma,
          rt,
          req.params.id,
          req.body,
          toDbId(req.auth!.userId),
        );
        await audit(req, 'fel.credit_note', req.params.id, { reason: req.body.reason });
        await certify(id);
        const inv = await prisma.invoice.findUniqueOrThrow({ where: { id } });
        return { status: inv.status, error: inv.error };
      },
    );

    app.get(
      '/api/fel/contingencies',
      { preHandler: manage, schema: { response: { 200: z.array(contingencyPeriodSchema) } } },
      () => contingencyPeriods(prisma),
    );

    app.post(
      '/api/fel/contingencies/notified',
      { preHandler: manage, schema: { body: contingencyNotifiedRequestSchema } },
      async (req) => {
        const r = await prisma.invoice.updateMany({
          where: { id: { in: req.body.invoiceIds.map(toDbId) }, accessNumber: { not: null } },
          data: { contingencyNotifiedAt: new Date() },
        });
        return { updated: r.count };
      },
    );

    // PDF firmado (RF-288): sin sesión, como en DENGO-POS; sin la firma correcta, 404
    app.get(
      '/api/fel/doc/:file',
      {
        schema: {
          params: z.object({ file: z.string().regex(/^[0-9A-Fa-f-]{36}\.pdf$/) }),
          querystring: z.object({ k: z.string().optional(), original: z.string().optional() }),
        },
      },
      async (req, reply) => {
        const uuid = req.params.file.slice(0, -4).toUpperCase();
        if (!verifyFelDocKey(uuid, req.query.k))
          throw new AppError('NOT_FOUND', 'La factura no existe');
        const pdf = await invoicePdf(prisma, rt, uuid, req.query.original === '1');
        return reply
          .header('content-type', 'application/pdf')
          .header('content-disposition', `inline; filename="factura-${uuid}.pdf"`)
          .header('cache-control', 'private, max-age=300')
          .send(pdf);
      },
    );

    done();
  };
}
