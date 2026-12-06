// Piezas comunes de los reportes (Docs/12 §1): sucursales visibles, filtros y la conversión de lo
// que devuelve PostgreSQL al formato del contrato. Las fórmulas viven en las vistas del esquema
// semantic (backend/sql/semantic) para que reportes, dashboard y chatbot den los mismos números.
import type {
  ColumnType,
  ReportColumn,
  ReportQuery,
  ReportRow,
} from '@mise/shared/contracts/reports';
import type { FastifyRequest } from 'fastify';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../core/errors.js';
import { toApiId, toDbId } from '../../core/ids.js';

export type Sql = Prisma.Sql;
export type DecimalInput = string | number | Prisma.Decimal;
export const sql = Prisma.sql;
export const raw = Prisma.raw;
export const empty = Prisma.empty;

/** Filtros ya resueltos: ids en formato de la base y las sucursales que el usuario puede ver. */
export interface Filters extends ReportQuery {
  branches: string[];
  /** Usuario que pide el reporte (dashboard.view_own) */
  viewerId: string;
}

/**
 * Sucursales del reporte: la pedida (si el usuario la puede ver) o todas las suyas.
 * Con branch.all son todas las del restaurante.
 */
export async function resolveBranches(
  prisma: PrismaClient,
  req: FastifyRequest,
  branchId: string | undefined,
): Promise<string[]> {
  const auth = req.auth!;
  const all = auth.permissions.includes('branch.all');
  if (branchId) {
    if (!all && !auth.branchIds.includes(branchId))
      throw new AppError('BRANCH_FORBIDDEN', 'No tienes acceso a esa sucursal');
    return [toDbId(branchId)];
  }
  if (!all) return auth.branchIds.map(toDbId);
  const branches = await prisma.branch.findMany({ select: { id: true } });
  return branches.map((b) => b.id);
}

/** `business_date BETWEEN from AND to AND branch_id = ANY(...)` sobre un alias. */
export function inPeriod(f: Pick<Filters, 'from' | 'to' | 'branches'>, alias = ''): Sql {
  const a = alias ? raw(`${alias}.`) : empty;
  return sql`${a}business_date BETWEEN ${f.from}::date AND ${f.to}::date AND ${a}branch_id = ANY(${f.branches}::uuid[])`;
}

/** Condición opcional: `AND col = valor` solo si el valor viene. */
export function andEq(column: string, value: string | undefined, cast = ''): Sql {
  if (value === undefined) return empty;
  return sql`AND ${raw(column)} = ${value}${raw(cast)}`;
}

/** Id de la API (ULID) → uuid de la base, o undefined. */
export const dbId = (id: string | undefined) => (id === undefined ? undefined : toDbId(id));

/**
 * Órdenes del periodo (PA-011): una por ocupación con al menos una cuenta pagada, en el día de
 * negocio de su última cuenta pagada. Trae comensales, mesero y tipo de orden de la ocupación.
 */
export function ordersCte(f: Filters, extra: Sql = empty): Sql {
  return sql`orders_p AS (
    SELECT * FROM (
      SELECT DISTINCT ON (occupancy_id) occupancy_id, business_date, branch_id, guests, waiter_id,
             waiter, order_type_code, order_type, requires_table, paid_local
      FROM semantic.bills_paid
      WHERE branch_id = ANY(${f.branches}::uuid[]) ${extra}
      ORDER BY occupancy_id, paid_at DESC
    ) o WHERE business_date BETWEEN ${f.from}::date AND ${f.to}::date
  )`;
}

// ── Formato de salida ───────────────────────────────────────────────────────

type Raw = unknown;

/** Texto de un valor que no es fecha ni Decimal (los objetos JSON de la bitácora, como JSON). */
function str(v: Raw): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
}

const decimal = (v: Raw) => new Prisma.Decimal(v as DecimalInput);

function cell(type: ColumnType, v: Raw): ReportRow[string] {
  if (v === null || v === undefined) return null;
  switch (type) {
    case 'money':
      // Decimal redondea half-up (Docs/12 §4 regla 1)
      return decimal(v).toFixed(2);
    case 'percent':
      return Number(decimal(v).toFixed(1));
    case 'number':
      return decimal(v).toDecimalPlaces(3).toString();
    case 'integer':
    case 'duration':
      return Math.round(Number(v));
    case 'boolean':
      return Boolean(v);
    case 'date':
      return v instanceof Date ? v.toISOString().slice(0, 10) : str(v);
    case 'datetime':
      return v instanceof Date ? v.toISOString() : str(v);
    case 'text':
      return str(v);
  }
}

/** Filas crudas de PostgreSQL → filas del contrato, según el tipo de cada columna. */
export function shape(columns: ReportColumn[], rows: Record<string, Raw>[]): ReportRow[] {
  return rows.map((r) => Object.fromEntries(columns.map((c) => [c.key, cell(c.type, r[c.key])])));
}

/** Fila de totales: suma de las columnas indicadas; las demás quedan vacías o con su etiqueta. */
export function totalsRow(
  columns: ReportColumn[],
  rows: ReportRow[],
  sum: string[],
  extra: Record<string, ReportRow[string]> = {},
): ReportRow {
  const out: ReportRow = Object.fromEntries(columns.map((c) => [c.key, null]));
  out[columns[0]!.key] = 'Total';
  for (const key of sum) {
    const type = columns.find((c) => c.key === key)!.type;
    const total = rows.reduce((acc, r) => acc.plus(decimal(r[key] ?? 0)), new Prisma.Decimal(0));
    out[key] = cell(type, total);
  }
  return { ...out, ...extra };
}

/** a / b × 100 con un decimal; null si b es 0 (Docs/12 §4 regla 5). */
export function pct(a: Raw, b: Raw): number | null {
  const den = decimal(b ?? 0);
  if (den.isZero()) return null;
  return Number(
    decimal(a ?? 0)
      .div(den)
      .times(100)
      .toFixed(1),
  );
}

/** (actual − anterior) / anterior × 100; null con base 0. */
export function change(current: Raw, previous: Raw): number | null {
  const prev = decimal(previous ?? 0);
  if (prev.isZero()) return null;
  return Number(
    decimal(current ?? 0)
      .minus(prev)
      .div(prev)
      .times(100)
      .toFixed(1),
  );
}

export const apiId = (v: string | null) => (v === null ? null : toApiId(v));
