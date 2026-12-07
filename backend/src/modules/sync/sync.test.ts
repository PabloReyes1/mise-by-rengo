import { newId } from '@mise/shared/domain/ids';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../core/app.js';
import { toApiId, toDbId } from '../../core/ids.js';
import { resetDb } from '../../core/test-db.js';
import { prisma, setupFixture, registerTestDevice } from '../../core/test-app.js';

type Headers = Record<string, string>;

let app: App;
let admin: Headers;
let tableId: string;

async function login(): Promise<Headers> {
  const device = await registerTestDevice('ADMIN', 'D');
  const session = (
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-device-id': device.deviceId, 'x-device-token': device.deviceToken },
      payload: { username: 'dev', password: 'desarrollo-local' },
    })
  ).json();
  return { authorization: `Bearer ${session.accessToken}`, 'x-device-id': device.deviceId };
}

function rename(name: string, key?: string, headers: Headers = admin) {
  return app.inject({
    method: 'PUT',
    url: `/api/tables/${tableId}`,
    headers: key ? { ...headers, 'idempotency-key': key } : headers,
    payload: { name, version: 0 },
  });
}

beforeEach(async () => {
  ({ app } = await setupFixture({ rateLimits: { loginPerMinute: 1000 } }));
  admin = await login();
  const zone = (
    await app.inject({ method: 'POST', url: '/api/zones', headers: admin, payload: { name: 'Z' } })
  ).json();
  tableId = (
    await app.inject({
      method: 'POST',
      url: '/api/tables',
      headers: admin,
      payload: { zoneId: zone.id, name: '1', capacity: 4 },
    })
  ).json().id;
});
afterAll(async () => {
  await resetDb(prisma);
});

describe('Idempotency-Key (Docs/08 §1, Docs/09 §4.2)', () => {
  it('la misma clave repite la primera respuesta sin repetir la acción', async () => {
    const key = newId();
    const first = await rename('A', key);
    expect(first.statusCode).toBe(200);
    // Sin la clave, repetir con version 0 sería STALE_VERSION; con la clave es la misma respuesta
    const again = await rename('A', key);
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await prisma.syncOperation.count()).toBe(1);
    const op = await prisma.syncOperation.findUniqueOrThrow({ where: { idempotencyKey: key } });
    expect(op).toMatchObject({
      opType: 'PUT /api/tables/:id',
      entityId: tableId,
      status: 'APLICADA',
    });
    expect(op.deviceId).toBe(toDbId(admin['x-device-id']!));
  });

  it('otra clave es otra acción', async () => {
    await rename('A', newId());
    const second = await rename('B', newId());
    expect(second.json().error.code).toBe('STALE_VERSION');
  });

  it('un error de negocio también se repite igual (RECHAZADA)', async () => {
    await rename('A');
    const key = newId();
    const rejected = await rename('B', key);
    expect(rejected.statusCode).toBe(409);
    const again = await rename('B', key);
    expect(again.statusCode).toBe(409);
    expect(again.headers['idempotent-replay']).toBe('true');
    const op = await prisma.syncOperation.findUniqueOrThrow({ where: { idempotencyKey: key } });
    expect(op.status).toBe('RECHAZADA');
  });

  it('una clave usada en otra ruta se rechaza', async () => {
    const key = newId();
    await rename('A', key);
    const res = await app.inject({
      method: 'POST',
      url: '/api/zones',
      headers: { ...admin, 'idempotency-key': key },
      payload: { name: 'Terraza' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('otro dispositivo no puede reutilizar la clave', async () => {
    const key = newId();
    await rename('A', key);
    const other = await login();
    expect((await rename('A', key, other)).statusCode).toBe(400);
  });

  it('una clave con formato inválido se rechaza', async () => {
    expect((await rename('A', 'x')).statusCode).toBe(400);
  });

  it('sin sesión la clave no cambia nada: responde 401', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: `/api/tables/${tableId}`,
      headers: { 'idempotency-key': newId() },
      payload: { name: 'A', version: 0 },
    });
    expect(res.statusCode).toBe(401);
    expect(await prisma.syncOperation.count()).toBe(0);
  });
});

describe('Llave de los QR entre dispositivos (Docs/09 §6.5)', () => {
  const getKeys = (headers: Headers) =>
    app.inject({ method: 'GET', url: '/api/sync/offline-key', headers });

  it('todos los dispositivos de la sucursal reciben la misma llave', async () => {
    const a = (await getKeys(admin)).json();
    const b = (await getKeys(await login())).json();
    expect(a.keys).toHaveLength(1);
    expect(a.keys[0].version).toBe(1);
    expect(Buffer.from(a.keys[0].key, 'base64')).toHaveLength(32);
    expect(b).toEqual(a);
  });

  it('dar de baja un dispositivo cambia la llave y deja la anterior para leer', async () => {
    const before = (await getKeys(admin)).json().keys[0];
    const other = await login();
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/devices/${other['x-device-id']}`,
      headers: admin,
    });
    expect(res.statusCode).toBe(204);
    const after = (await getKeys(admin)).json().keys;
    expect(after).toHaveLength(2);
    expect(after[0].version).toBe(2);
    expect(after[0].key).not.toBe(before.key);
    expect(after[1]).toEqual(before);
    // El dado de baja ya no la puede pedir
    expect((await getKeys(other)).statusCode).toBe(403);
  });

  it('sin sesión no hay llave', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/sync/offline-key' })).statusCode).toBe(
      401,
    );
  });
});

describe('copias por QR sin original (Docs/09 §6.5)', () => {
  it('a las 24 h queda QR_SIN_ORIGEN para el gerente, una sola vez', async () => {
    const branch = await prisma.branch.findFirstOrThrow();
    const payload = {
      kind: 'K',
      branchId: toApiId(branch.id),
      deviceId: admin['x-device-id'],
      createdAt: new Date().toISOString(),
      order: {
        id: newId(),
        occupancyId: newId(),
        roundNumber: 1,
        tempFolio: 'M3-0005',
        table: '5 · Salón',
        customerName: null,
        waiterName: 'Ana',
        guests: 2,
        sentAt: new Date().toISOString(),
        items: [
          { id: newId(), quantity: 1, name: 'Café', modifiers: [], components: [], note: null },
        ],
      },
    };
    const send = (p: object) =>
      app.inject({
        method: 'POST',
        url: '/api/sync/qr-orphans',
        headers: admin,
        payload: { payload: p },
      });
    expect((await send(payload)).json()).toEqual({ arrived: false, created: true });
    expect((await send(payload)).json()).toEqual({ arrived: false, created: false });
    const list = (
      await app.inject({ method: 'GET', url: '/api/sync/conflicts', headers: admin })
    ).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      type: 'QR_SIN_ORIGEN',
      entities: { orderId: payload.order.id },
    });
    expect(list[0].summary).toContain('M3-0005');
    // Copia de otra sucursal
    expect((await send({ ...payload, branchId: newId() })).statusCode).toBe(400);
  });
});

describe('registro de cortes de conexión (Docs/09 §12)', () => {
  it('guarda cada corte una sola vez con su duración', async () => {
    const log = {
      id: newId(),
      offlineFrom: '2026-11-30T18:00:00.000Z',
      offlineTo: '2026-11-30T18:12:30.000Z',
      pendingOpsMax: 7,
      networkType: '4g',
    };
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/sync/connectivity-logs',
        headers: admin,
        payload: { logs: [log] },
      });
    expect((await send()).json()).toEqual({ saved: 1 });
    expect((await send()).json()).toEqual({ saved: 0 });
    const row = await prisma.connectivityLog.findFirstOrThrow();
    expect(row).toMatchObject({ durationS: 750, pendingOpsMax: 7, networkType: '4g' });
  });
});

describe('sync/push por lotes (Docs/09 §4.2 regla 4)', () => {
  const push = (operations: object[], headers: Headers = admin) =>
    app.inject({ method: 'POST', url: '/api/sync/push', headers, payload: { operations } });
  const op = (path: string, body: object, method = 'POST', key = newId()) => ({
    idempotencyKey: key,
    method,
    path,
    body,
  });

  it('aplica en orden y responde por acción; repetir el lote no repite nada', async () => {
    const zone = (await app.inject({ method: 'GET', url: '/api/zones', headers: admin })).json()[0];
    const ops = [
      op('/tables', { zoneId: zone.id, name: '20', capacity: 2 }),
      op(`/tables/${tableId}`, { name: 'Ventana', version: 0 }, 'PUT'),
    ];
    const first = (await push(ops)).json();
    expect(first.results.map((r: { result: string }) => r.result)).toEqual([
      'APLICADA',
      'APLICADA',
    ]);
    expect(first.results[1].body.name).toBe('Ventana');
    const again = (await push(ops)).json();
    expect(again.results.map((r: { result: string }) => r.result)).toEqual([
      'DUPLICADA',
      'DUPLICADA',
    ]);
    expect(await prisma.diningTable.count({ where: { name: '20' } })).toBe(1);
    expect(await prisma.syncOperation.count()).toBe(2);
  });

  it('un error de negocio es RECHAZADA y el lote sigue', async () => {
    const res = (
      await push([
        op(`/tables/${tableId}`, { name: 'A', version: 7 }, 'PUT'),
        op(`/tables/${tableId}`, { name: 'B', version: 0 }, 'PUT'),
      ])
    ).json();
    expect(res.results[0]).toMatchObject({ result: 'RECHAZADA', statusCode: 409 });
    expect(res.results[0].body.error.code).toBe('STALE_VERSION');
    expect(res.results[1].result).toBe('APLICADA');
  });

  it('si se rechaza una acción, las siguientes sobre lo mismo no se aplican', async () => {
    const res = (
      await push([
        { ...op(`/tables/${tableId}`, { name: 'A', version: 7 }, 'PUT'), entityId: tableId },
        { ...op(`/tables/${tableId}`, { name: 'B', version: 0 }, 'PUT'), entityId: tableId },
      ])
    ).json();
    expect(res.results[1].result).toBe('RECHAZADA');
    expect(res.results[1].body.error.code).toBe('DEPENDENCY_REJECTED');
    expect(
      (await prisma.diningTable.findFirstOrThrow({ where: { id: toDbId(tableId) } })).name,
    ).toBe('1');
  });

  it('abrir turno no entra por lote (solo en línea)', async () => {
    const res = (await push([op('/shifts', { id: newId() })])).json();
    expect(res.results[0]).toMatchObject({ result: 'RECHAZADA', statusCode: 400 });
  });

  it('sin sesión no se acepta el lote', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/sync/push',
      payload: { operations: [op('/zones', { name: 'X' })] },
    });
    expect(res.statusCode).toBe(401);
  });

  it('más de 50 acciones no caben en un lote', async () => {
    const ops = Array.from({ length: 51 }, () => op('/zones', { name: 'X' }));
    expect((await push(ops)).statusCode).toBe(400);
  });
});

describe('sync/pull (Docs/08 §3.3)', () => {
  it('devuelve los eventos posteriores al seq que tenía el dispositivo', async () => {
    const start = (
      await app.inject({ method: 'GET', url: '/api/sync/pull?sinceSeq=0', headers: admin })
    ).json();
    expect(start.resync).toBe(false);
    const before = start.lastSeq;
    await app.inject({
      method: 'POST',
      url: '/api/occupancies',
      headers: admin,
      payload: { id: newId(), orderTypeCode: 'PARA_LLEVAR', guests: 1 },
    });
    const res = (
      await app.inject({
        method: 'GET',
        url: `/api/sync/pull?sinceSeq=${before}`,
        headers: admin,
      })
    ).json();
    expect(res.resync).toBe(false);
    expect(res.events.length).toBeGreaterThan(0);
    expect(res.lastSeq).toBeGreaterThan(before);
    expect(res.events.every((e: { seq: number }) => e.seq > before)).toBe(true);
  });
});
