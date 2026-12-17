// Ejecuta el SQL del asistente con solo lectura (Docs/10 §3, capas 1, 2 y 5).
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { buildScopedSql } from './semantic.js';
import { AssistantSqlError, validateSql } from './sql-guard.js';

export const MAX_ROWS = 2000;
const STATEMENT_TIMEOUT = '5s';

export type Row = Record<string, string | number | boolean | null>;

export interface QueryResult {
  columns: string[];
  rows: Row[];
  rowCount: number;
  truncated: boolean;
}

export interface Scope {
  /** uuid de las sucursales visibles */
  branches: string[];
  /** reports.financial */
  financial: boolean;
}

function normalize(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Prisma.Decimal) return v.toNumber();
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const iso = v.toISOString();
    // Las vistas ya dan la hora local del negocio (timestamp sin zona): se lee tal cual
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  return JSON.stringify(v);
}

/**
 * Corre el SQL del modelo (ya validado aquí) sobre las vistas filtradas por el alcance. `db` es la
 * conexión del rol _ro (DATABASE_URL_RO) o, en desarrollo, la normal: la transacción es de solo
 * lectura igual.
 */
export async function runScopedQuery(
  db: PrismaClient,
  rawSql: string,
  scope: Scope,
): Promise<QueryResult> {
  const sql = validateSql(rawSql);
  const full = buildScopedSql(sql, MAX_ROWS + 1);
  let raw: Record<string, unknown>[];
  try {
    raw = await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
        // Sin esquemas en el camino: un nombre suelto solo encuentra las vistas (CTE) del asistente
        await tx.$executeRawUnsafe('SET LOCAL search_path TO pg_temp');
        return tx.$queryRawUnsafe<Record<string, unknown>[]>(full, scope.branches, scope.financial);
      },
      { timeout: 10_000, maxWait: 5_000 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/statement timeout|canceling statement/i.test(message))
      throw new AssistantSqlError(
        'La consulta tardó más de 5 s. Agrega filtros de fecha o agrupa más.',
      );
    // El mensaje de PostgreSQL va al modelo para que corrija su SQL
    const pg =
      /(?:ERROR|Message):\s*`?([^`\n]+)/.exec(message)?.[1] ??
      message.split('\n').filter(Boolean).at(-1) ??
      message;
    throw new AssistantSqlError(`Error de SQL: ${pg.slice(0, 400)}`);
  }
  const truncated = raw.length > MAX_ROWS;
  const rows = (truncated ? raw.slice(0, MAX_ROWS) : raw).map((r) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(r)) out[k] = normalize(v);
    return out;
  });
  const columns = rows.length ? Object.keys(rows[0]!) : [];
  return { columns, rows, rowCount: rows.length, truncated };
}
