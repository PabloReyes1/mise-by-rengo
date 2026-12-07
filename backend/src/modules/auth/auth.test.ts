import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { authenticate } from '../../core/auth.js';
import { resetDb } from '../../core/test-db.js';
import { createUser, prisma, registerTestDevice, setupFixture } from '../../core/test-app.js';
import { authorize } from './index.js';
import { verifySecret } from '../../core/secrets.js';

let app: App;

interface Device {
  deviceId: string;
  deviceToken: string;
  offlinePrefix: string;
}
interface Session {
  accessToken: string;
  refreshToken: string;
  permissions: string[];
}

/** Equipo ya registrado (alguien entró antes en él, SC-74) */
async function pair(
  type: 'WAITER' | 'CASH' | 'KDS' | 'ADMIN' = 'ADMIN',
  name = 'Tablet admin',
): Promise<Device> {
  const d = await registerTestDevice(type, name);
  return { ...d, offlinePrefix: '' };
}

function deviceHeaders(d: Device) {
  return { 'x-device-id': d.deviceId, 'x-device-token': d.deviceToken };
}

async function login(d: Device, username: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: deviceHeaders(d),
    payload: { username, password },
  });
}

async function session(
  d: Device,
  username = 'dev',
  password = 'desarrollo-local',
): Promise<Session> {
  const res = await login(d, username, password);
  expect(res.statusCode).toBe(200);
  return res.json();
}

function bearer(d: Device, s: Session) {
  return { authorization: `Bearer ${s.accessToken}`, 'x-device-id': d.deviceId };
}

beforeEach(async () => {
  ({ app } = await setupFixture({
    rateLimits: { loginPerMinute: 1000 },
    register: (a) => {
      // Ruta de prueba para la autorización 🔑
      a.post(
        '/api/prueba/reabrir',
        { preHandler: [authenticate, authorize('bill.reopen')] },
        (req) => ({
          authorizedBy: req.authorizedBy,
        }),
      );
    },
  }));
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('el equipo se registra solo al entrar (SC-74)', () => {
  const freshLogin = (payload: object, url = '/api/auth/login', headers = {}) =>
    app.inject({ method: 'POST', url, headers, payload });

  it('sin equipo previo: entra con usuario y contraseña y recibe el token y el prefijo', async () => {
    const res = await freshLogin({ username: 'dev', password: 'desarrollo-local' });
    expect(res.statusCode).toBe(200);
    const { device } = res.json();
    expect(device.deviceToken.length).toBeGreaterThanOrEqual(32);
    expect(device.type).toBe('ADMIN');
    expect(device.offlinePrefix).toBe('A1');
    expect(await prisma.auditLog.count({ where: { action: 'device.registered' } })).toBe(1);
  });

  it('el tipo sale del rol: mesero, caja y cocina', async () => {
    await createUser('ana', 'Mesero');
    await createUser('caro', 'Cajero');
    await createUser('coco', 'Cocina');
    const type = async (username: string) =>
      (await freshLogin({ username, password: 'clave-segura-123' })).json().device;
    expect(await type('ana')).toMatchObject({ type: 'WAITER', offlinePrefix: 'M1' });
    expect(await type('caro')).toMatchObject({ type: 'CASH', offlinePrefix: 'C1' });
    expect(await type('coco')).toMatchObject({ type: 'KDS', offlinePrefix: 'K1' });
  });

  it('con un equipo ya registrado lo reutiliza (sin token nuevo) y toma el rol de quien entra', async () => {
    const first = (await freshLogin({ username: 'dev', password: 'desarrollo-local' })).json();
    await createUser('ana', 'Mesero');
    const headers = deviceHeaders({ ...first.device, offlinePrefix: '' });
    const again = (
      await freshLogin(
        { username: 'ana', password: 'clave-segura-123' },
        '/api/auth/login',
        headers,
      )
    ).json();
    expect(again.device.deviceId).toBe(first.device.deviceId);
    expect(again.device.deviceToken).toBeUndefined();
    expect(again.device.type).toBe('WAITER');
    expect(await prisma.device.count()).toBe(1);
  });

  it('el usuario no distingue mayúsculas', async () => {
    const res = await freshLogin({ username: 'DEV', password: 'desarrollo-local' });
    expect(res.statusCode).toBe(200);
  });
});

describe('iniciar sesión con usuario y contraseña', () => {
  it('devuelve la sesión con permisos y sucursales', async () => {
    const d = await pair();
    const s = await session(d);
    expect(s.accessToken).toBeTruthy();
    expect(s.permissions).toContain('config.roles');
  });

  it('contraseña incorrecta: 401 sin decir qué estuvo mal, y queda en la bitácora', async () => {
    const d = await pair();
    const res = await login(d, 'dev', 'otra');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toBe('Usuario o contraseña incorrectos');
    expect(await prisma.auditLog.count({ where: { action: 'auth.login_failed' } })).toBe(1);
  });

  it('tras 5 intentos fallidos la cuenta se bloquea aunque después la contraseña sea correcta', async () => {
    const d = await pair();
    for (let i = 0; i < 5; i++) await login(d, 'dev', 'otra');
    const res = await login(d, 'dev', 'desarrollo-local');
    expect(res.statusCode).toBe(423);
    expect(res.json().error.code).toBe('ACCOUNT_LOCKED');
  });

  it('un usuario inactivo no puede entrar (RF-030)', async () => {
    const d = await pair();
    await prisma.user.update({ where: { username: 'dev' }, data: { active: false } });
    expect((await login(d, 'dev', 'desarrollo-local')).statusCode).toBe(401);
  });
});

describe('PIN en dispositivos compartidos (RF-032)', () => {
  it('lista solo los usuarios con PIN de la sucursal del dispositivo', async () => {
    const d = await pair('CASH', 'Caja 1');
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/device-users',
      headers: deviceHeaders(d),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((u: { fullName: string }) => u.fullName)).toEqual([
      'Usuario de desarrollo',
    ]);
  });

  it('con ?permission= lista solo a quienes pueden autorizar esa acción 🔑 (SC-40)', async () => {
    await createUser('ana', 'Mesero', { pin: '1234' });
    const d = await pair('WAITER', 'Celular de Ana');
    const names = async (url: string) =>
      (await app.inject({ method: 'GET', url, headers: deviceHeaders(d) }))
        .json()
        .map((u: { fullName: string }) => u.fullName);
    expect(await names('/api/auth/device-users')).toEqual(['ana', 'Usuario de desarrollo']);
    // El mesero no tiene table.transfer_waiter (doc 03 §4): solo el usuario de desarrollo
    expect(await names('/api/auth/device-users?permission=table.transfer_waiter')).toEqual([
      'Usuario de desarrollo',
    ]);
    expect(await names('/api/auth/device-users?permission=no.existe')).toEqual([]);
  });

  it('entra con usuario + PIN y rechaza un PIN o usuario incorrecto con PIN_INVALID', async () => {
    const d = await pair('CASH', 'Caja 1');
    const pin = (username: string, value: string, headers = deviceHeaders(d)) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/pin',
        headers,
        payload: { username, pin: value },
      });
    expect((await pin('dev', '0000')).statusCode).toBe(200);
    // También en un equipo nuevo, sin registrar
    const fresh = await pin('dev', '0000', {} as ReturnType<typeof deviceHeaders>);
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().device.deviceToken).toBeTruthy();
    const bad = await pin('dev', '9999');
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('PIN_INVALID');
    const nobody = await pin('nadie', '0000');
    expect(nobody.json().error).toMatchObject({
      code: 'PIN_INVALID',
      message: 'Usuario o PIN incorrectos',
    });
  });
});

describe('refrescar y cerrar sesión (S-04)', () => {
  it('el refresh rota el token: el anterior deja de servir', async () => {
    const d = await pair();
    const s = await session(d);
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().refreshToken).not.toBe(s.refreshToken);
    const reused = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(reused.statusCode).toBe(401);
  });

  it('la sesión vence tras 12 horas sin actividad', async () => {
    const d = await pair();
    const s = await session(d);
    await prisma.deviceSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(res.statusCode).toBe(401);
  });

  it('cerrar sesión revoca el refresh token', async () => {
    const d = await pair();
    const s = await session(d);
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: bearer(d, s),
      payload: { refreshToken: s.refreshToken },
    });
    expect(out.statusCode).toBe(204);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('revocar dispositivo (RF-035)', () => {
  it('un equipo revocado no puede operar; al volver a entrar se registra como equipo nuevo', async () => {
    const admin = await pair();
    const adminSession = await session(admin);
    const caja = await pair('CASH', 'Caja 1');
    const cajaSession = await session(caja);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/devices/${caja.deviceId}`,
      headers: bearer(admin, adminSession),
    });
    expect(del.statusCode).toBe(204);

    const op = await app.inject({
      method: 'POST',
      url: '/api/prueba/reabrir',
      headers: bearer(caja, cajaSession),
    });
    expect(op.statusCode).toBe(403);
    expect(op.json().error.code).toBe('DEVICE_REVOKED');
    const again = await login(caja, 'dev', 'desarrollo-local');
    expect(again.statusCode).toBe(200);
    expect(again.json().device.deviceId).not.toBe(caja.deviceId);
  });
});

describe('autorización 🔑 con el PIN de otro usuario (RF-033, Docs/08 §1)', () => {
  it('sin el permiso y sin autorización responde AUTHORIZATION_REQUIRED', async () => {
    const d = await pair('WAITER', 'Celular');
    await createUser('ana', 'Mesero');
    const s = await session(d, 'ana', 'clave-segura-123');
    const res = await app.inject({
      method: 'POST',
      url: '/api/prueba/reabrir',
      headers: bearer(d, s),
      payload: {},
    });
    expect(res.json().error).toMatchObject({
      code: 'AUTHORIZATION_REQUIRED',
      details: { permission: 'bill.reopen' },
    });
  });

  it('con el PIN de un usuario que tiene el permiso, pasa y queda quién autorizó', async () => {
    const d = await pair('WAITER', 'Celular');
    await createUser('ana', 'Mesero');
    const s = await session(d, 'ana', 'clave-segura-123');
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: 'dev' } });
    const { toApiId } = await import('../../core/ids.js');
    const res = await app.inject({
      method: 'POST',
      url: '/api/prueba/reabrir',
      headers: bearer(d, s),
      payload: { authorization: { userId: toApiId(dev.id), pin: '0000' } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().authorizedBy).toBe(toApiId(dev.id));
  });

  it('con un PIN incorrecto responde PIN_INVALID', async () => {
    const d = await pair('WAITER', 'Celular');
    await createUser('ana', 'Mesero');
    const s = await session(d, 'ana', 'clave-segura-123');
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: 'dev' } });
    const { toApiId } = await import('../../core/ids.js');
    const res = await app.inject({
      method: 'POST',
      url: '/api/prueba/reabrir',
      headers: bearer(d, s),
      payload: { authorization: { userId: toApiId(dev.id), pin: '1234' } },
    });
    expect(res.json().error.code).toBe('PIN_INVALID');
  });
});

describe('límite de intentos de login por IP (SC-09)', () => {
  it('pasado el límite por minuto responde 429 RATE_LIMITED', async () => {
    const limited = await setupFixture({ rateLimits: { loginPerMinute: 2 } });
    const payload = { username: 'dev', pin: '1111' };
    await limited.app.inject({ method: 'POST', url: '/api/auth/pin', payload });
    await limited.app.inject({ method: 'POST', url: '/api/auth/pin', payload });
    const res = await limited.app.inject({ method: 'POST', url: '/api/auth/pin', payload });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
  });
});

describe('🔑 sin conexión: pin_cache (Docs/09 §7)', () => {
  it('el equipo de caja o administración recibe los hash de PIN; el de un mesero no', async () => {
    await createUser('ana', 'Mesero', { pin: '1234' });
    const caja = await pair('CASH', 'Caja 1');
    const s = await session(caja);
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/pin-cache',
      headers: { ...bearer(caja, s), ...deviceHeaders(caja) },
    });
    expect(res.statusCode).toBe(200);
    const ana = res.json().users.find((u: { fullName: string }) => u.fullName === 'ana');
    expect(ana.username).toBe('ana');
    expect(ana.pinHash).toMatch(/^\$argon2id\$/);
    expect(await verifySecret(ana.pinHash, '1234')).toBe(true);
    expect(ana.permissions).toContain('order.create');
    expect(ana.permissions).not.toContain('table.transfer_waiter');

    const cel = await pair('WAITER', 'Celular');
    const s2 = await session(cel, 'ana', 'clave-segura-123');
    const no = await app.inject({
      method: 'GET',
      url: '/api/auth/pin-cache',
      headers: { ...bearer(cel, s2), ...deviceHeaders(cel) },
    });
    expect(no.statusCode).toBe(403);
  });
});
