// Rutas de dashboard y reportes (Docs/08 §2.10). Dueño: Deniscito (H4 #24).
//   GET /api/dashboard/today          dashboard.view_all (o view_own: solo sus mesas)
//   GET /api/reports                  catálogo que el usuario puede ver (reports.view)
//   GET /api/reports/:code            ejecuta el reporte (+ reports.financial 💰 / reports.audit 🔒)
//   GET /api/reports/:code/export     CSV o Excel (reports.export)
import {
  dashboardQuerySchema,
  dashboardSchema,
  reportExportQuerySchema,
  reportInfoSchema,
  reportQuerySchema,
  reportResultSchema,
  type ReportQuery,
  type ReportResult,
} from '@mise/shared/contracts/reports';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { toDbId } from '../../core/ids.js';
import { authorize } from '../auth/index.js';
import { REPORTS, reportByCode, type Availability, type ReportDef } from './catalog.js';
import { dashboardToday } from './dashboard.service.js';
import { toCsv, toXlsx } from './export.js';
import { resolveBranches } from './query.js';

const codeParams = z.object({ code: z.string().regex(/^RPT-\d{3}$/) });

function allowed(req: FastifyRequest, r: ReportDef): boolean {
  const p = req.auth!.permissions;
  return (
    (!r.financial || p.includes('reports.financial')) && (!r.audit || p.includes('reports.audit'))
  );
}

export const reportsRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  const { prisma } = app;

  async function availability(): Promise<Availability> {
    const [settings, license] = await Promise.all([
      prisma.clientSettings.findFirst({ select: { tipsEnabled: true } }),
      prisma.license.findFirst({ select: { modules: true } }),
    ]);
    const modules = (license?.modules ?? {}) as Record<string, unknown>;
    return { tipsEnabled: settings?.tipsEnabled ?? false, recipesOn: modules['recipes'] !== false };
  }

  async function runReport(
    req: FastifyRequest,
    code: string,
    query: ReportQuery,
  ): Promise<ReportResult> {
    const report = reportByCode(code);
    const ctx = await availability();
    if (!report || (report.available && !report.available(ctx)))
      throw new AppError('NOT_FOUND', 'Ese reporte no existe o no aplica a este restaurante');
    if (!allowed(req, report)) throw new AppError('FORBIDDEN', 'Tu rol no puede ver este reporte');
    const branches = await resolveBranches(prisma, req, query.branchId);
    const out = await report.run(prisma, {
      ...query,
      branches,
      viewerId: toDbId(req.auth!.userId),
    });
    return {
      code: report.code,
      title: report.title,
      ...out,
      generatedAt: new Date().toISOString(),
    };
  }

  app.get(
    '/api/dashboard/today',
    {
      preHandler: [authenticate],
      schema: { querystring: dashboardQuerySchema, response: { 200: dashboardSchema } },
    },
    async (req) => {
      const p = req.auth!.permissions;
      const scope = p.includes('dashboard.view_all')
        ? 'ALL'
        : p.includes('dashboard.view_own')
          ? 'OWN'
          : null;
      if (!scope) throw new AppError('FORBIDDEN', 'Tu rol no puede ver el dashboard');
      const branches = await resolveBranches(prisma, req, req.query.branchId);
      return dashboardToday(prisma, { branches, viewerId: toDbId(req.auth!.userId) }, scope);
    },
  );

  app.get(
    '/api/reports',
    {
      preHandler: [authenticate, authorize('reports.view')],
      schema: { response: { 200: z.array(reportInfoSchema) } },
    },
    async (req) => {
      const ctx = await availability();
      return REPORTS.filter((r) => (!r.available || r.available(ctx)) && allowed(req, r)).map(
        ({ code, title, group, description, financial, audit, filters }) => ({
          code,
          title,
          group,
          description,
          financial,
          audit,
          filters,
        }),
      );
    },
  );

  app.get(
    '/api/reports/:code',
    {
      preHandler: [authenticate, authorize('reports.view')],
      schema: {
        params: codeParams,
        querystring: reportQuerySchema,
        response: { 200: reportResultSchema },
      },
    },
    (req) => runReport(req, req.params.code, req.query),
  );

  app.get(
    '/api/reports/:code/export',
    {
      preHandler: [authenticate, authorize('reports.view'), authorize('reports.export')],
      schema: {
        params: codeParams,
        querystring: z.intersection(reportQuerySchema, reportExportQuerySchema),
      },
    },
    async (req, reply) => {
      const { format, separator, ...query } = req.query;
      const report = await runReport(req, req.params.code, query);
      const [settings, user, branch] = await Promise.all([
        prisma.clientSettings.findFirst({ select: { currencySymbol: true, timezone: true } }),
        prisma.user.findUnique({
          where: { id: toDbId(req.auth!.userId) },
          select: { fullName: true },
        }),
        query.branchId
          ? prisma.branch.findUnique({
              where: { id: toDbId(query.branchId) },
              select: { name: true },
            })
          : null,
      ]);
      const ctx = {
        currencySymbol: settings?.currencySymbol ?? 'Q',
        timeZone: settings?.timezone ?? 'America/Guatemala',
        filters: `Del ${query.from} al ${query.to}, ${branch ? `sucursal ${branch.name}` : 'todas tus sucursales'}`,
        generatedBy: user?.fullName ?? '',
      };
      const name = `${report.code}_${query.from}_${query.to}`;
      if (format === 'csv') {
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="${name}.csv"`)
          .send(toCsv(report, ctx, separator));
      }
      return reply
        .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="${name}.xlsx"`)
        .send(await toXlsx(report, ctx));
    },
  );

  done();
};
