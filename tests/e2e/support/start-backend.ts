// Arranca el backend de E2E (lo llama webServer de playwright.config.ts; también sirve para k6):
//   1. crea la base mise_e2e si no existe;
//   2. genera el cliente de Prisma y aplica las migraciones;
//   3. la llena con el seed de demo (Docs/14 §0) con 7 días de historia;
//   4. pone la licencia de pruebas (plan con FEL y sin límite práctico de equipos, SC-101);
//   5. deja el backend escuchando en 127.0.0.1:API_PORT con FEL simulado.
// Uso: node tests/e2e/support/start-backend.ts   (E2E_SKIP_SEED=1 reusa la base ya sembrada)
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import {
  API_PORT,
  E2E_DB_NAME,
  ROOT,
  adminDatabaseUrl,
  backendEnv,
  e2eDatabaseUrl,
} from './env.ts';

const BACKEND = join(ROOT, 'backend');
const env = { ...process.env, ...backendEnv() };

function log(msg: string): void {
  console.log(`[e2e-backend] ${msg}`);
}

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(`pnpm ${args.join(' ')}`, {
      cwd: BACKEND,
      env,
      stdio: 'inherit',
      shell: true,
    });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`pnpm ${args.join(' ')} → ${code}`)),
    );
  });
}

async function ensureDatabase(): Promise<void> {
  const name = new URL(e2eDatabaseUrl()).pathname.slice(1);
  const client = new pg.Client({ connectionString: adminDatabaseUrl() });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) {
      log(`creando la base ${name}`);
      await client.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
    }
  } finally {
    await client.end();
  }
}

/** SC-101: plan PRO_FEL (FEL simulado) y límite de equipos alto: cada contexto de navegador es un equipo. */
async function setTestLicense(): Promise<void> {
  const plans = JSON.parse(readFileSync(join(ROOT, 'templates', 'seed', 'plans.json'), 'utf8')) as {
    plans: Record<string, { modules: object; limits: Record<string, number> }>;
  };
  const plan = plans.plans['PRO_FEL']!;
  const limits = { ...plan.limits, devices: 1000, aiQuestions: 100 };
  const client = new pg.Client({ connectionString: e2eDatabaseUrl() });
  await client.connect();
  try {
    await client.query(
      `UPDATE license SET plan = 'PRO_FEL', modules = $1::jsonb, limits = $2::jsonb, status = 'ACTIVA', valid_until = NULL`,
      [JSON.stringify(plan.modules), JSON.stringify(limits)],
    );
  } finally {
    await client.end();
  }
}

const dbName = new URL(e2eDatabaseUrl()).pathname.slice(1);
if (!/(e2e|test|qa|demo|staging)/i.test(dbName)) {
  throw new Error(`La base "${dbName}" no parece de pruebas: E2E borra y siembra la base.`);
}
await ensureDatabase();
if (process.env['E2E_SKIP_SEED'] !== '1') {
  await run(['exec', 'prisma', 'generate']);
  log(`migraciones en ${E2E_DB_NAME}`);
  await run(['exec', 'prisma', 'migrate', 'deploy']);
  log('seed de demo (7 días)');
  // --si: el seed solo reconoce test/dev/qa/demo/staging; aquí ya se revisó que sea la de E2E
  // Las mesas que abren las pruebas quedan libres (el estado "en vivo" del seed depende de la hora)
  await run(['seed:demo', '--dias', '7', '--si', '--libres', '5,6,7,9,10,11,12']);
}
await setTestLicense();
log(`backend en el puerto ${API_PORT}`);
const server = spawn('pnpm exec tsx --conditions=@mise/source src/server.ts', {
  cwd: BACKEND,
  env,
  stdio: 'inherit',
  shell: true,
});
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.kill(signal));
}
