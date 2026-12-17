// Acceso directo a la base de E2E para preparar casos (plan de la licencia) y revisar resultados
// que la pantalla no muestra (sin duplicados). Nunca se usa con otra base que no sea la de E2E.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { API_URL, ROOT, e2eDatabaseUrl } from './env.ts';

export async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: e2eDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

type PlanName = 'BASICO' | 'PRO' | 'PRO_FEL';

/**
 * Cambia el plan de la licencia (módulos y límites de templates/seed/plans.json, Docs/21 §11).
 * Siempre con un límite alto de equipos: cada contexto de navegador registra un equipo (SC-101).
 */
export async function setPlan(plan: PlanName): Promise<void> {
  const plans = JSON.parse(readFileSync(join(ROOT, 'templates', 'seed', 'plans.json'), 'utf8')) as {
    plans: Record<string, { modules: object; limits: Record<string, number> }>;
  };
  const chosen = plans.plans[plan]!;
  await query(`UPDATE license SET plan = $1, modules = $2::jsonb, limits = $3::jsonb`, [
    plan,
    JSON.stringify(chosen.modules),
    JSON.stringify({ ...chosen.limits, devices: 1000, aiQuestions: 100 }),
  ]);
  await waitForPublicPlan(plan);
}

/**
 * El backend guarda la licencia en caché 30 s (config/license.ts); la configuración pública, que es
 * la que mira la app para mostrar u ocultar módulos, tarda hasta eso en cambiar.
 */
async function waitForPublicPlan(plan: PlanName): Promise<void> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${API_URL}/api/config/public`);
    const body = (await res.json()) as { plan?: string };
    if (body.plan === plan) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`La configuración pública no mostró el plan ${plan} en 45 s`);
}

/** Pedidos y ocupaciones abiertas de una mesa (por su nombre en el mapa, ej. "7"). */
export async function tableActivity(tableName: string) {
  const [row] = await query<{ occupancies: string; orders: string; items: string }>(
    `SELECT count(DISTINCT oc.id) AS occupancies, count(DISTINCT o.id) AS orders,
            count(DISTINCT i.id) AS items
       FROM occupancies oc
       JOIN dining_tables t ON t.id = oc.table_id
       LEFT JOIN orders o ON o.occupancy_id = oc.id
       LEFT JOIN order_items i ON i.order_id = o.id
      WHERE t.name = $1 AND oc.status = 'ABIERTA'`,
    [tableName],
  );
  return {
    occupancies: Number(row?.occupancies ?? 0),
    orders: Number(row?.orders ?? 0),
    items: Number(row?.items ?? 0),
  };
}
