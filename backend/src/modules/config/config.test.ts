import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { toDbId } from '../../core/ids.js';
import { resetDb } from '../../core/test-db.js';
import { createUser, prisma, setupFixture, registerTestDevice } from '../../core/test-app.js';
import { effectiveLicense } from './license.js';

let app: App;
let branchId: string;
let headers: Record<string, string>;

async function loginAs(username: string, password: string) {
  const device = await registerTestDevice('ADMIN', 'Admin');
  const session = (
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-device-id': device.deviceId, 'x-device-token': device.deviceToken },
      payload: { username, password },
    })
  ).json();
  return { authorization: `Bearer ${session.accessToken}`, 'x-device-id': device.deviceId };
}

beforeEach(async () => {
  ({ app, branchId } = await setupFixture({
    rateLimits: { loginPerMinute: 1000 },
  }));
  headers = await loginAs('dev', 'desarrollo-local');
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('effectiveLicense (RF-256, S-32)', () => {
  const today = new Date('2026-11-12T12:00:00Z');
  const base = { status: 'ACTIVA', graceDays: 5 };

  it('sin fecha de vencimiento sigue activa', () => {
    expect(effectiveLicense({ ...base, validUntil: null }, today)).toMatchObject({
      status: 'ACTIVA',
      daysLeft: null,
    });
  });

  it('antes de vencer está activa y dice cuántos días faltan', () => {
    expect(effectiveLicense({ ...base, validUntil: new Date('2026-11-20') }, today)).toMatchObject({
      status: 'ACTIVA',
      daysLeft: 8,
    });
  });

  it('vencida pero dentro de los días de gracia: GRACIA', () => {
    expect(effectiveLicense({ ...base, validUntil: new Date('2026-11-10') }, today).status).toBe(
      'GRACIA',
    );
  });

  it('pasados los días de gracia: SOLO_LECTURA', () => {
    expect(effectiveLicense({ ...base, validUntil: new Date('2026-11-01') }, today).status).toBe(
      'SOLO_LECTURA',
    );
  });

  it('con 0 días de gracia pasa a solo lectura al día siguiente de vencer', () => {
    expect(
      effectiveLicense(
        { status: 'ACTIVA', graceDays: 0, validUntil: new Date('2026-11-11') },
        today,
      ).status,
    ).toBe('SOLO_LECTURA');
  });

  it('SUSPENDIDA manda sobre las fechas', () => {
    expect(
      effectiveLicense({ ...base, status: 'SUSPENDIDA', validUntil: null }, today).status,
    ).toBe('SUSPENDIDA');
  });
});

describe('GET /api/config/public', () => {
  it('es público y trae lo que la PWA necesita antes de iniciar sesión', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config/public' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      tradeName: 'La Fonda de Prueba',
      themeId: 'botanical-graphite',
      currency: 'GTQ',
      currencySymbol: 'Q',
      timeZone: 'America/Guatemala',
      licenseStatus: 'ACTIVA',
      modules: { recipes: true, fel: false },
      plan: 'MVP',
    });
  });
});

describe('PUT /api/config/settings (config.restaurant)', () => {
  it('guarda, sube settingsVersion y deja la bitácora con solo lo que cambió', async () => {
    const current = (
      await app.inject({ method: 'GET', url: '/api/config/settings', headers })
    ).json();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: { tradeName: 'La Fonda', settingsVersion: current.settingsVersion },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      tradeName: 'La Fonda',
      settingsVersion: current.settingsVersion + 1,
    });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'config.settings.update' },
    });
    expect(log.after).toEqual({ tradeName: 'La Fonda' });
  });

  it('con una versión vieja responde 409 STALE_VERSION', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: { tradeName: 'Otro', settingsVersion: 0 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('STALE_VERSION');
  });

  it('rechaza un primary del cliente que no cumple el contraste y dice qué falla (Docs/18 §6)', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: { colorPrimaryOverride: '#A5A58D', settingsVersion: 1 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(res.json().error.message).toMatch(/contraste/);
  });

  it('rechaza un tema que no existe', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: { themeId: 'tema-que-no-existe', settingsVersion: 1 },
    });
    expect(res.statusCode).toBe(400);
  });

  it('un mesero no puede cambiar la configuración', async () => {
    await createUser('ana', 'Mesero');
    const waiter = await loginAs('ana', 'clave-segura-123');
    const res = await app.inject({ method: 'GET', url: '/api/config/settings', headers: waiter });
    expect(res.json().error.code).toBe('AUTHORIZATION_REQUIRED');
  });
});

describe('licencia: solo lectura y suspendida (RF-252, RF-256)', () => {
  it('en SOLO_LECTURA se puede consultar pero no modificar', async () => {
    await prisma.license.updateMany({ data: { validUntil: new Date('2020-01-01'), graceDays: 0 } });
    const read = await app.inject({ method: 'GET', url: '/api/config/settings', headers });
    expect(read.statusCode).toBe(200);
    const write = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: { tradeName: 'X', settingsVersion: 1 },
    });
    expect(write.statusCode).toBe(402);
    expect(write.json().error.code).toBe('LICENSE_READ_ONLY');
  });

  it('SUSPENDIDA responde 402 en todo salvo /api/health', async () => {
    await prisma.license.updateMany({ data: { status: 'SUSPENDIDA' } });
    const res = await app.inject({ method: 'GET', url: '/api/config/settings', headers });
    expect(res.json().error.code).toBe('LICENSE_SUSPENDED');
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
  });
});

describe('sucursales y plantillas de ticket', () => {
  it('crear una sucursal le copia las plantillas de ticket y una estación de cocina', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/branches',
      headers,
      payload: {
        name: 'Zona 10',
        address: '',
        phone: '',
        timezone: null,
        folioPrefix: 'Z',
        active: true,
      },
    });
    expect(res.statusCode).toBe(201);
    const id = toDbId(res.json().id);
    expect(await prisma.ticketTemplate.count({ where: { branchId: id } })).toBe(5);
    expect(await prisma.kitchenStation.count({ where: { branchId: id, isDefault: true } })).toBe(1);
  });

  it('edita el pie del recibo de una sucursal', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: `/api/branches/${branchId}/ticket-templates/RECIBO`,
      headers,
      payload: { footer: '¡Vuelva pronto!' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ docType: 'RECIBO', footer: '¡Vuelva pronto!' });
  });

  it('el mesero lee las plantillas para imprimir, pero no las edita (H3 #21)', async () => {
    await createUser('ana', 'Mesero', { password: 'clave-mesero-1' });
    const ana = await loginAs('ana', 'clave-mesero-1');
    const url = `/api/branches/${branchId}/ticket-templates`;
    const list = await app.inject({ method: 'GET', url, headers: ana });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toHaveLength(5);
    const edit = await app.inject({
      method: 'PUT',
      url: `${url}/RECIBO`,
      headers: ana,
      payload: { footer: 'x' },
    });
    expect(edit.json().error.code).toBe('AUTHORIZATION_REQUIRED');
  });
});

describe('GET /api/reasons (motivos para el mesero)', () => {
  it('el mesero lee los motivos de cancelación activos, sin permisos de configuración', async () => {
    await createUser('ana', 'Mesero');
    const waiter = await loginAs('ana', 'clave-segura-123');
    const res = await app.inject({
      method: 'GET',
      url: '/api/reasons?type=CANCEL_ITEM',
      headers: waiter,
    });
    expect(res.statusCode).toBe(200);
    const reasons = res.json<{ type: string; name: string }[]>();
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((r) => r.type === 'CANCEL_ITEM')).toBe(true);
  });

  it('sin sesión no se pueden leer', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/reasons' })).statusCode).toBe(401);
  });

  it('un tipo que no existe → 400', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/reasons?type=OTRO', headers });
    expect(res.statusCode).toBe(400);
  });
});

describe('KDS: umbrales y recordatorio (SC-54, doc 17 §5 arreglo 4)', () => {
  it('por defecto: 5 y 10 min, recordatorio cada 2 min; se guardan y salen en la config pública', async () => {
    const current = (
      await app.inject({ method: 'GET', url: '/api/config/settings', headers })
    ).json();
    expect(current.kds).toEqual({ warnMin: 5, lateMin: 10, reminderSec: 120, volume: 0.8 });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: {
        kds: { warnMin: 8, lateMin: 15, reminderSec: 300, volume: 0.6 },
        settingsVersion: current.settingsVersion,
      },
    });
    expect(res.statusCode).toBe(200);
    const pub = (await app.inject({ method: 'GET', url: '/api/config/public' })).json();
    expect(pub.kds).toEqual({ warnMin: 8, lateMin: 15, reminderSec: 300, volume: 0.6 });
  });

  it('"atrasado" antes de "por vencer" no se acepta', async () => {
    const current = (
      await app.inject({ method: 'GET', url: '/api/config/settings', headers })
    ).json();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/settings',
      headers,
      payload: {
        kds: { warnMin: 20, lateMin: 10, reminderSec: 120, volume: 0.8 },
        settingsVersion: current.settingsVersion,
      },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('plan: módulos con candado y límites (RF-257, RF-258)', () => {
  const setPlan = (modules: object, limits: object) =>
    prisma.license.updateMany({ data: { modules, limits } });

  it('Básico: el dashboard y los reportes responden MODULE_DISABLED', async () => {
    await setPlan({ advancedReports: false, recipes: false }, {});
    for (const url of ['/api/dashboard/today', '/api/reports', '/api/reports/options']) {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code).toBe('MODULE_DISABLED');
      expect(res.json().error.details.module).toBe('advancedReports');
    }
  });

  it('la configuración pública dice el plan y qué módulos trae', async () => {
    await prisma.license.updateMany({ data: { plan: 'BASICO', modules: { recipes: false } } });
    const res = (await app.inject({ method: 'GET', url: '/api/config/public' })).json();
    expect(res.plan).toBe('BASICO');
    expect(res.modules.recipes).toBe(false);
    expect(res).toHaveProperty('platformWhatsapp');
  });

  it('un equipo nuevo por encima del límite no se registra; los registrados siguen entrando', async () => {
    const active = await prisma.device.count({ where: { revokedAt: null } });
    await setPlan({}, { devices: active });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'dev', password: 'desarrollo-local' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PLAN_LIMIT');
    expect(res.json().error.message).toContain(`${active} equipos`);
    // El equipo que ya existía entra sin problema
    expect((await loginAs('dev', 'desarrollo-local')).authorization).toMatch(/^Bearer /);
  });

  it('sin multiBranch no se crea una segunda sucursal', async () => {
    await setPlan({ multiBranch: false }, {});
    const res = await app.inject({
      method: 'POST',
      url: '/api/branches',
      headers,
      payload: {
        name: 'Zona 10',
        address: '',
        phone: '',
        timezone: null,
        folioPrefix: 'Z',
        active: true,
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PLAN_LIMIT');
  });

  it('con multiBranch se respeta limits.branches', async () => {
    await setPlan({ multiBranch: true }, { branches: 2 });
    const create = (name: string, folioPrefix: string) =>
      app.inject({
        method: 'POST',
        url: '/api/branches',
        headers,
        payload: { name, address: '', phone: '', timezone: null, folioPrefix, active: true },
      });
    expect((await create('Zona 10', 'Z')).statusCode).toBe(201);
    expect((await create('Zona 4', 'Y')).json().error.code).toBe('PLAN_LIMIT');
  });
});
