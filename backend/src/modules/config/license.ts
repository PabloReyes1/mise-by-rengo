// Licencia y módulos activos (RF-252, RF-256, PA-015, S-32).
import { moduleOn, type LICENSE_STATUSES, type ModuleKey } from '@mise/shared/contracts/config';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../core/errors.js';

type LicenseStatus = (typeof LICENSE_STATUSES)[number];
const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(d: Date): number {
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY_MS);
}

/**
 * Estado efectivo: SUSPENDIDA manda; si no, se calcula con valid_until y grace_days.
 * Los días se cuentan en fecha UTC (SC-15).
 */
export function effectiveLicense(
  license: { status: string; validUntil: Date | null; graceDays: number },
  today = new Date(),
): { status: LicenseStatus; daysLeft: number | null } {
  if (license.status === 'SUSPENDIDA') return { status: 'SUSPENDIDA', daysLeft: null };
  if (!license.validUntil) return { status: 'ACTIVA', daysLeft: null };
  const daysLeft = utcDay(license.validUntil) - utcDay(today);
  if (daysLeft >= 0) return { status: 'ACTIVA', daysLeft };
  if (-daysLeft <= license.graceDays) return { status: 'GRACIA', daysLeft };
  return { status: 'SOLO_LECTURA', daysLeft };
}

/** Lee la licencia con una caché corta (se consulta en cada petición). */
export function licenseReader(app: FastifyInstance, cacheMs = 30_000) {
  let cached: { at: number; value: Awaited<ReturnType<typeof load>> } | undefined;
  async function load() {
    const license = await app.prisma.license.findFirst();
    if (!license) return null;
    return { ...license, ...effectiveLicense(license) };
  }
  return {
    async get() {
      if (!cached || Date.now() - cached.at >= cacheMs)
        cached = { at: Date.now(), value: await load() };
      return cached.value;
    },
    invalidate() {
      cached = undefined;
    },
  };
}

/** Rutas que funcionan aunque la licencia esté suspendida (RF-252). */
const ALWAYS_ALLOWED = ['/api/health', '/api/time', '/api/config/public'];
/** Rutas de sesión: en solo lectura hay que poder entrar a consultar. */
const SESSION_ROUTES = ['/api/auth/'];
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export function licenseGuard(reader: ReturnType<typeof licenseReader>) {
  return async (req: FastifyRequest) => {
    const path = req.url.split('?')[0]!;
    if (!path.startsWith('/api/') || ALWAYS_ALLOWED.includes(path)) return;
    const license = await reader.get();
    if (!license) return; // sin licencia cargada (base vacía): no se bloquea
    if (license.status === 'SUSPENDIDA') {
      throw new AppError('LICENSE_SUSPENDED', 'El servicio está suspendido. Contacta a DENGO.');
    }
    if (
      license.status === 'SOLO_LECTURA' &&
      !READ_METHODS.includes(req.method) &&
      !SESSION_ROUTES.some((p) => path.startsWith(p))
    ) {
      throw new AppError(
        'LICENSE_READ_ONLY',
        'La licencia venció: puedes consultar y exportar, pero no hacer cambios. Contacta a DENGO.',
      );
    }
  };
}

// ─── Plan: módulos y límites (RF-257 a RF-259, Docs/21 §11) ──────────────────

type Db = PrismaClient | Prisma.TransactionClient;

const MODULE_NAMES: Record<ModuleKey, string> = {
  recipes: 'Recetas y costeo',
  advancedReports: 'El dashboard y los reportes',
  multiBranch: 'Varias sucursales',
  ai: 'El asistente de IA',
  fel: 'La facturación electrónica',
};

/** Módulos y límites de la licencia, leídos en el momento (sin caché). */
export async function readPlan(db: Db) {
  const license = await db.license.findFirst({
    select: { plan: true, modules: true, limits: true },
  });
  return {
    plan: license?.plan ?? null,
    modules: (license?.modules ?? {}) as Record<string, unknown>,
    limits: (license?.limits ?? {}) as Record<string, unknown>,
  };
}

/** Falla con MODULE_DISABLED si el plan no incluye el módulo (RF-257). */
export async function assertModule(db: Db, key: ModuleKey) {
  const { modules } = await readPlan(db);
  if (!moduleOn(modules, key))
    throw new AppError('MODULE_DISABLED', `${MODULE_NAMES[key]} no está incluido en tu plan`, {
      module: key,
    });
}

/** preHandler de Fastify para rutas de un módulo del plan. */
export function requireModule(db: Db, key: ModuleKey) {
  return async () => assertModule(db, key);
}

/** Límite numérico del plan; null si la licencia no lo fija (sin límite). */
export function planLimit(limits: Record<string, unknown>, key: string): number | null {
  const value = limits[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** RF-258: cuántos equipos activos permite el plan. Falla con PLAN_LIMIT si ya no cabe otro. */
export async function assertDeviceRoom(db: Db) {
  const { limits } = await readPlan(db);
  const max = planLimit(limits, 'devices');
  if (max === null) return;
  const active = await db.device.count({ where: { revokedAt: null } });
  if (active >= max)
    throw new AppError(
      'PLAN_LIMIT',
      `Tu plan permite ${max} equipos. Desactiva uno en Administración › Dispositivos o pide más a DENGO.`,
      { limit: 'devices', max },
    );
}

/** RF-258: sucursales activas; se llama antes de crear o reactivar una. */
export async function assertBranchRoom(db: Db) {
  const { modules, limits } = await readPlan(db);
  const max = moduleOn(modules, 'multiBranch') ? planLimit(limits, 'branches') : 1;
  if (max === null) return;
  const active = await db.branch.count({ where: { active: true } });
  if (active >= max)
    throw new AppError(
      'PLAN_LIMIT',
      max === 1
        ? 'Tu plan incluye una sucursal. Para agregar otra, pide Mise Pro a DENGO.'
        : `Tu plan permite ${max} sucursales. Pide más a DENGO.`,
      { limit: 'branches', max },
    );
}
