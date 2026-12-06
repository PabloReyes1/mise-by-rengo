// Aplica las vistas del esquema semantic (backend/sql/semantic/*.sql, en orden) a la base del
// DATABASE_URL. Son CREATE OR REPLACE: se pueden aplicar las veces que sea (Docs/07 §5).
// En el servidor lo hacen nuevo-cliente.sh y desplegar.sh con psql (Docs/13 §4 paso 5); este
// comando es para desarrollo y para la base de pruebas.
//   pnpm --filter @mise/backend semantic
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function applySemanticViews(databaseUrl: string): string[] {
  const backendDir = join(import.meta.dirname, '..');
  const dir = join(backendDir, 'sql', 'semantic');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'execute', '--file', join(dir, file)], {
      cwd: backendDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  }
  return files;
}

// Como comando (no al importarlo desde las pruebas)
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env['DATABASE_URL'];
  if (!url) {
    console.error('[DB] Falta DATABASE_URL en el .env de la carpeta actual');
    process.exit(1);
  }
  const files = applySemanticViews(url);
  console.log(`[DB] Vistas semantic aplicadas: ${files.join(', ')}`);
}
