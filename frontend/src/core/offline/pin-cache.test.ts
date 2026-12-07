import { argon2id } from 'hash-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { sessionStore } from '../session/index.js';
import { metaStore } from './db.js';
import {
  offlineAuthorizers,
  PIN_LOCK_MS,
  routePermission,
  verifyOfflineLogin,
  verifyOfflinePin,
} from './pin-cache.js';

const ANA = '01JD4K7P0000000000000000A1';
const LUIS = '01JD4K7P0000000000000000A2';

// Mismos parámetros por defecto que @node-rs/argon2 en el servidor
const hashPin = (pin: string) =>
  argon2id({
    password: pin,
    salt: crypto.getRandomValues(new Uint8Array(16)),
    iterations: 3,
    memorySize: 4096,
    parallelism: 1,
    hashLength: 32,
    outputType: 'encoded',
  });

beforeAll(async () => {
  sessionStore.setDevice({
    deviceId: '01JD4K7P0000000000000000D1',
    deviceToken: 'x'.repeat(40),
    offlinePrefix: 'C1',
    branchId: '01JD4K7P0000000000000000B1',
    type: 'CASH',
  });
  await metaStore.set('pin-cache', [
    {
      id: ANA,
      fullName: 'Ana Gerente',
      username: 'ana',
      pinHash: await hashPin('4821'),
      permissions: ['cash.movement'],
    },
    {
      id: LUIS,
      fullName: 'Luis Mesero',
      username: 'luis',
      pinHash: await hashPin('1111'),
      permissions: [],
    },
  ]);
});

describe('🔑 sin conexión (Docs/09 §7)', () => {
  it('lista solo a quien tiene el permiso y valida su PIN', async () => {
    expect(await offlineAuthorizers('cash.movement')).toEqual([
      { id: ANA, fullName: 'Ana Gerente' },
    ]);
    await expect(verifyOfflinePin(ANA, '4821', 'cash.movement')).resolves.toBeUndefined();
    await expect(verifyOfflinePin(ANA, '0000', 'cash.movement')).rejects.toThrow('PIN incorrecto');
    await expect(verifyOfflinePin(LUIS, '1111', 'cash.movement')).rejects.toThrow(
      'no puede autorizar',
    );
  });

  it('5 intentos fallidos bloquean 15 minutos, también sin conexión', async () => {
    await metaStore.set('pin-fails', {});
    const now = Date.now();
    for (let i = 0; i < 5; i++)
      await expect(verifyOfflinePin(ANA, '9999', 'cash.movement', now)).rejects.toThrow(
        'PIN incorrecto',
      );
    await expect(verifyOfflinePin(ANA, '4821', 'cash.movement', now)).rejects.toThrow('bloqueada');
    await expect(
      verifyOfflinePin(ANA, '4821', 'cash.movement', now + PIN_LOCK_MS + 1),
    ).resolves.toBeUndefined();
  });

  it('el permiso sale de la ruta de la acción', () => {
    expect(routePermission('POST', '/shifts/abc/movements')).toBe('cash.movement');
    expect(routePermission('POST', '/bills/abc/pay')).toBe('payment.register');
    expect(routePermission('PATCH', '/bills/abc')).toBe('bill.split');
    expect(routePermission('POST', '/orders')).toBe('order.create');
    expect(routePermission('POST', '/kds/abc/accept')).toBeNull();
  });
});

describe('cambio de usuario sin conexión (Docs/09 §7, SC-75)', () => {
  it('entra con usuario + PIN guardados en la caja', async () => {
    await metaStore.set('pin-fails', {});
    await expect(verifyOfflineLogin(' Luis ', '1111')).resolves.toEqual({
      id: LUIS,
      fullName: 'Luis Mesero',
      username: 'luis',
      permissions: [],
    });
    await expect(verifyOfflineLogin('luis', '2222')).rejects.toThrow('Usuario o PIN incorrecto');
    await expect(verifyOfflineLogin('pedro', '1111')).rejects.toThrow('ya estaban guardados');
  });

  it('la sesión provisional guarda el PIN para completarla al volver la conexión', () => {
    sessionStore.enterOffline(
      { id: LUIS, fullName: 'Luis Mesero', username: 'luis', permissions: ['order.create'] },
      '1111',
    );
    const s = sessionStore.getSession()!;
    expect(s.user.username).toBe('luis');
    expect(s.permissions).toEqual(['order.create']);
    expect(s.provisional).toEqual({ username: 'luis', pin: '1111' });
  });
});
