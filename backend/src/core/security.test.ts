// Pruebas de seguridad de la API (Docs/14 §6). Las que ya viven en otros archivos:
// PR-400 token de otro cliente (core/auth.test.ts), PR-405 y PR-406 asistente y rol _ro
// (modules/ai/ai.test.ts) y PR-408 bitácora solo INSERT (modules/audit/audit.test.ts).
import { newId } from '@mise/shared/domain/ids';
import type { RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REQUIRED_PERMISSION } from '../modules/auth/authorize.js';
import type { App } from './app.js';
import { createUser, prisma, registerTestDevice, setupFixture } from './test-app.js';
import { resetDb } from './test-db.js';

interface ProtectedRoute {
  method: string;
  url: string;
  permissions: string[];
}

let app: App;
const routes: ProtectedRoute[] = [];
/** Rutas sin authorize(): públicas, solo con sesión o con su propia revisión dentro */
const unguarded: string[] = [];

/**
 * Revisadas una por una (2026-12-17): públicas por diseño (entrar, salud, logo, imágenes, PDF de FEL
 * con firma HMAC), de lectura que necesita cualquier rol para operar, o con la revisión dentro de
 * la ruta (motivos: config.payments o config.discounts; pin-cache: solo cajas; mesas: a cargo o 🔑;
 * dashboard y asistente: plan y permiso propios). Una ruta nueva sin permiso hace fallar la prueba
 * hasta que alguien la revise y la agregue aquí.
 */
const REVIEWED_UNGUARDED = [
  'GET /api/ai/queries',
  'GET /api/ai/usage',
  'GET /api/auth/device-users',
  'GET /api/auth/pin-cache',
  'GET /api/bills/:id/discounts',
  'GET /api/branches/:id/ticket-templates',
  'GET /api/cash-registers',
  'GET /api/config/logo',
  'GET /api/config/public',
  'GET /api/dashboard/today',
  'GET /api/fel/doc/:file',
  'GET /api/fel/receipt-info',
  'GET /api/floor',
  'GET /api/health',
  'GET /api/menu',
  'GET /api/occupancies',
  'GET /api/occupancies/:id',
  'GET /api/occupancies/:id/bills',
  'GET /api/occupancies/:id/orders',
  'GET /api/payment-methods',
  'GET /api/permissions',
  'GET /api/products/:id/image',
  'GET /api/reasons',
  'GET /api/roles',
  'GET /api/sync/conflicts/count',
  'GET /api/sync/offline-key',
  'GET /api/sync/pull',
  'GET /api/time',
  'PATCH /api/occupancies/:id',
  'POST /api/ai/ask',
  'POST /api/ai/queries/:id/run',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/pin',
  'POST /api/auth/refresh',
  'POST /api/reasons',
  'POST /api/sync/connectivity-logs',
  'POST /api/sync/push',
  'POST /api/sync/qr-orphans',
  'PUT /api/reasons/:id',
];

/** Permisos que piden los preHandler de authorize() de una ruta. */
function permissionsOf(route: RouteOptions): string[] {
  const handlers = [route.preHandler ?? []].flat(2) as unknown[];
  return handlers.flatMap((h) =>
    typeof h === 'function' && REQUIRED_PERMISSION in h
      ? [(h as unknown as Record<symbol, string>)[REQUIRED_PERMISSION]!]
      : [],
  );
}

beforeAll(async () => {
  ({ app } = await setupFixture({
    rateLimits: { loginPerMinute: 1000 },
    onRoute: (route) => {
      const permissions = permissionsOf(route);
      for (const method of [route.method].flat()) {
        if (method === 'HEAD') continue;
        if (permissions.length === 0) unguarded.push(`${method} ${route.url}`);
        else routes.push({ method, url: route.url, permissions });
      }
    },
  }));
});

afterAll(async () => {
  await app.close();
  await resetDb(prisma);
});

async function loginAs(username: string, roleName: string) {
  await createUser(username, roleName, { password: 'clave-segura-123', pin: '4321' });
  const device = await registerTestDevice('WAITER', `Equipo de ${username}`);
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { 'x-device-id': device.deviceId, 'x-device-token': device.deviceToken },
    payload: { username, password: 'clave-segura-123' },
  });
  expect(res.statusCode).toBe(200);
  const body = res.json<{ accessToken: string; permissions: string[] }>();
  return {
    permissions: body.permissions,
    headers: { authorization: `Bearer ${body.accessToken}`, 'x-device-id': device.deviceId },
  };
}

/**
 * Respuestas que se dan antes de llegar a la lógica de la ruta: los datos no son válidos (Fastify
 * valida antes de los preHandler) o el plan no trae el módulo (FEL no está en el plan de prueba).
 */
function rejectedBeforeHandler(status: number, code: string): boolean {
  return (
    (status === 400 && code === 'VALIDATION_ERROR') ||
    (status === 403 && code === 'MODULE_DISABLED')
  );
}

describe('PR-403: sin el permiso, la API no deja pasar (todas las rutas protegidas)', () => {
  it('registra las rutas protegidas con su permiso', () => {
    // Si este número baja mucho, alguien quitó authorize() de varias rutas
    expect(routes.length).toBeGreaterThan(80);
    expect(routes).toContainEqual(
      expect.objectContaining({ method: 'GET', url: '/api/reports/:code' }),
    );
  });

  it('las rutas sin permiso son solo las revisadas', () => {
    expect(unguarded.sort()).toEqual([...REVIEWED_UNGUARDED].sort());
  });

  it.each(['Mesero', 'Cocina', 'Cajero', 'Gerente'])(
    '%s: cada ruta cuyo permiso no tiene responde 403 (o 400 por datos) y nunca la ejecuta',
    async (roleName) => {
      const user = await loginAs(`seg-${roleName.toLowerCase()}`, roleName);
      const forbidden = routes.filter((r) =>
        r.permissions.some((p) => !user.permissions.includes(p)),
      );
      expect(forbidden.length).toBeGreaterThan(0);

      const leaks: string[] = [];
      let denied = 0;
      for (const r of forbidden) {
        const url = r.url.replace(/:[A-Za-z]+/g, () => newId());
        const res = await app.inject({
          method: r.method as 'GET',
          url,
          headers: user.headers,
          ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }),
        });
        const code = res.json<{ error?: { code?: string } }>().error?.code ?? '';
        if (res.statusCode === 403 && code === 'AUTHORIZATION_REQUIRED') denied++;
        else if (!rejectedBeforeHandler(res.statusCode, code))
          leaks.push(`${r.method} ${r.url} → ${res.statusCode} ${code}`);
      }
      expect(leaks).toEqual([]);
      expect(denied).toBeGreaterThan(0);
    },
  );

  it('sin sesión ninguna ruta protegida responde datos', async () => {
    const leaks: string[] = [];
    for (const r of routes) {
      const res = await app.inject({
        method: r.method as 'GET',
        url: r.url.replace(/:[A-Za-z]+/g, () => newId()),
        ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }),
      });
      if (res.statusCode !== 401 && res.statusCode !== 400)
        leaks.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });
});

describe('PR-402: fuerza bruta de PIN', () => {
  it('tras 5 PIN equivocados la cuenta se bloquea aunque después el PIN sea correcto', async () => {
    await createUser('seg-pin', 'Mesero', { pin: '2468' });
    const pin = (value: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/pin',
        payload: { username: 'seg-pin', pin: value },
      });
    for (let i = 0; i < 5; i++) {
      const res = await pin(`000${i}`);
      expect(res.json().error.code).toBe('PIN_INVALID');
    }
    const locked = await pin('2468');
    expect(locked.statusCode).toBe(423);
    expect(locked.json().error.code).toBe('ACCOUNT_LOCKED');
    // Cada intento queda en la bitácora
    expect(await prisma.auditLog.count({ where: { action: 'auth.pin_failed' } })).toBe(5);
  });
});

describe('PR-404: inyección SQL en los filtros de reportes', () => {
  const ATTACKS = [
    "' OR '1'='1",
    "x'; DROP TABLE bills; --",
    '1) UNION SELECT username, password_hash FROM users --',
    '\\x27; SELECT pg_sleep(5); --',
  ];

  it('los textos de los filtros van como parámetros: sin errores, sin datos de más y sin cambios', async () => {
    const admin = await loginAs('seg-admin', 'Administrador');
    const list = await app.inject({ method: 'GET', url: '/api/reports', headers: admin.headers });
    const codes = list.json<{ code: string }[]>().map((r) => r.code);
    expect(codes.length).toBeGreaterThan(20);
    const usersBefore = await prisma.user.count();

    const failures: string[] = [];
    for (const code of codes) {
      for (const attack of ATTACKS) {
        const qs = new URLSearchParams({
          from: '2026-01-01',
          to: '2026-01-31',
          orderType: attack.slice(0, 40),
          action: attack,
        });
        const res = await app.inject({
          method: 'GET',
          url: `/api/reports/${code}?${qs.toString()}`,
          headers: admin.headers,
        });
        const text = res.body;
        if (res.statusCode >= 500) failures.push(`${code}: ${res.statusCode}`);
        if (/password_hash|\$argon2/i.test(text)) failures.push(`${code}: devolvió credenciales`);
      }
    }
    expect(failures).toEqual([]);

    // Fechas y sucursal no aceptan texto libre
    const badDate = await app.inject({
      method: 'GET',
      url: `/api/reports/${codes[0]}?from=${encodeURIComponent("2026-01-01' OR '1'='1")}&to=2026-01-31`,
      headers: admin.headers,
    });
    expect(badDate.statusCode).toBe(400);

    // La base sigue igual
    expect(await prisma.user.count()).toBe(usersBefore);
    await expect(prisma.bill.count()).resolves.toBeGreaterThanOrEqual(0);
  });
});
