// Ambiente de las pruebas E2E (Docs/14 §1 y §11). Base, puertos y variables del backend de prueba.
// Usa una base APARTE (mise_e2e) para no chocar con la de desarrollo ni con la de las pruebas
// unitarias (mise_test), que otra persona puede estar usando al mismo tiempo.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Puertos que no chocan con los de desarrollo (backend 3000, frontend 5173). */
export const API_PORT = Number(process.env['E2E_API_PORT'] ?? 3195);
export const WEB_PORT = Number(process.env['E2E_WEB_PORT'] ?? 5195);
export const API_URL = `http://127.0.0.1:${API_PORT}`;
export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

/** Nombre de la base de E2E: el seed solo acepta nombres con test/dev/qa/demo/staging. */
export const E2E_DB_NAME = 'mise_e2e';

function readEnvKey(file: string, key: string): string | undefined {
  if (!existsSync(file)) return undefined;
  const match = readFileSync(file, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
  const value = match?.[1]?.trim();
  return value ? value : undefined;
}

/**
 * URL de la base de E2E. Se toma de E2E_DATABASE_URL o, si no está, del servidor y usuario de
 * backend/.env.test (TEST_DATABASE_URL) o backend/.env (DATABASE_URL) cambiando solo el nombre.
 */
export function e2eDatabaseUrl(): string {
  const explicit = process.env['E2E_DATABASE_URL'];
  if (explicit) return explicit;
  const base =
    readEnvKey(join(ROOT, 'backend', '.env.test'), 'TEST_DATABASE_URL') ??
    readEnvKey(join(ROOT, 'backend', '.env'), 'DATABASE_URL');
  if (!base) {
    throw new Error(
      'Falta la base de E2E: define E2E_DATABASE_URL o crea backend/.env.test (Docs/14 §11).',
    );
  }
  const url = new URL(base);
  url.pathname = `/${E2E_DB_NAME}`;
  return url.toString();
}

/** URL de la base "postgres" del mismo servidor, para crear la de E2E si no existe. */
export function adminDatabaseUrl(): string {
  const url = new URL(e2eDatabaseUrl());
  url.pathname = '/postgres';
  return url.toString();
}

/**
 * Variables del backend de E2E. El JWT es fijo y solo de pruebas (no es un secreto: la base se
 * borra en cada corrida). FEL con el simulador (Docs/22) y CF permitido para probar la factura.
 */
export function backendEnv(): Record<string, string> {
  return {
    CLIENT_NAME: 'E2E',
    PORT: String(API_PORT),
    DATABASE_URL: e2eDatabaseUrl(),
    JWT_SECRET: 'e2e'.repeat(43),
    LOG_LEVEL: 'warn',
    PUBLIC_DOMAIN: `127.0.0.1:${WEB_PORT}`,
    MIN_FRONTEND_VERSION: '0.0.0',
    FEL_PROVIDER: 'mock',
    FEL_ALLOW_CF: 'true',
    FEL_RETRY_MINUTES: '0',
  };
}
