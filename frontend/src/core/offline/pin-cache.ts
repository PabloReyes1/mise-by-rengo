// 🔑 sin conexión (Docs/09 §7, `pin_cache`). Solo cajas y equipos de administración guardan el
// hash argon2id del PIN y los permisos de quienes pueden autorizar; sin conexión el PIN se valida
// aquí y la acción se guarda con { authorization }. El servidor vuelve a validar PIN y permiso al
// sincronizar. Los intentos fallidos también se cuentan sin conexión (5 → 15 min).
import type { PinCacheResponse } from '@mise/shared/contracts/auth';
import { argon2Verify } from 'hash-wasm';
import { apiFetch } from '../api/index.js';
import { sessionStore } from '../session/index.js';
import { metaStore } from './db.js';

const KEY = 'pin-cache';
const FAILS = 'pin-fails';
export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MS = 15 * 60_000;

type CachedUser = PinCacheResponse['users'][number];
interface Fails {
  [userId: string]: { count: number; lockedUntil: number | null };
}

/** Solo las cajas y administración reciben los PIN (un celular de mesero no). */
export function keepsPinCache(): boolean {
  const type = sessionStore.getDevice()?.type;
  return type === 'CASH' || type === 'ADMIN';
}

export async function refreshPinCache(): Promise<void> {
  if (!keepsPinCache() || !sessionStore.getSession()) return;
  try {
    const res = await apiFetch<PinCacheResponse>('/auth/pin-cache');
    await metaStore.set(KEY, res.users);
  } catch {
    // Sin conexión: se queda con lo que tenía
  }
}

async function cached(): Promise<CachedUser[]> {
  if (!keepsPinCache()) return [];
  return (await metaStore.get<CachedUser[]>(KEY)) ?? [];
}

/** Quiénes pueden autorizar `permission` sin conexión, según lo guardado. */
export async function offlineAuthorizers(
  permission: string,
): Promise<{ id: string; fullName: string }[]> {
  return (await cached())
    .filter((u) => u.permissions.includes(permission))
    .map(({ id, fullName }) => ({ id, fullName }));
}

/** Compara el PIN con el hash guardado, contando los intentos fallidos (5 → 15 min). */
async function checkPin(user: CachedUser, pin: string, now: number): Promise<void> {
  const fails = (await metaStore.get<Fails>(FAILS)) ?? {};
  const mine = fails[user.id];
  if (mine?.lockedUntil && mine.lockedUntil > now) {
    throw new Error('La cuenta está bloqueada por intentos fallidos. Intenta en 15 minutos.');
  }
  const ok = await argon2Verify({ password: pin, hash: user.pinHash }).catch(() => false);
  if (!ok) {
    const count = (mine?.lockedUntil ? 0 : (mine?.count ?? 0)) + 1;
    await metaStore.set(FAILS, {
      ...fails,
      [user.id]: {
        count: count >= PIN_MAX_FAILS ? 0 : count,
        lockedUntil: count >= PIN_MAX_FAILS ? now + PIN_LOCK_MS : null,
      },
    });
    throw new Error('Usuario o PIN incorrecto');
  }
  if (mine) {
    const rest = { ...fails };
    delete rest[user.id];
    await metaStore.set(FAILS, rest);
  }
}

/**
 * Valida el PIN sin conexión. Lanza un Error con el mensaje para la ventana 🔑 si es incorrecto,
 * si esa persona no puede autorizar o si está bloqueada por intentos.
 */
export async function verifyOfflinePin(
  userId: string,
  pin: string,
  permission: string,
  now = Date.now(),
): Promise<void> {
  const user = (await cached()).find((u) => u.id === userId);
  if (!user) throw new Error('PIN incorrecto');
  try {
    await checkPin(user, pin, now);
  } catch (error) {
    throw error instanceof Error && error.message === 'Usuario o PIN incorrecto'
      ? new Error('PIN incorrecto')
      : error;
  }
  if (!user.permissions.includes(permission)) {
    throw new Error('Ese usuario no puede autorizar esta acción');
  }
}

/** ¿Este equipo puede recibir a otra persona sin conexión? (caja o administración con PIN guardados) */
export async function canEnterOffline(): Promise<boolean> {
  return (await cached()).length > 0;
}

/**
 * Cambio de usuario sin conexión (Docs/09 §7, SC-75): usuario + PIN contra lo guardado en la caja.
 * Devuelve sus datos y permisos; lanza un Error con el mensaje para la pantalla si no entra.
 */
export async function verifyOfflineLogin(
  username: string,
  pin: string,
  now = Date.now(),
): Promise<{ id: string; fullName: string; username: string; permissions: string[] }> {
  const name = username.trim().toLowerCase();
  const user = (await cached()).find((u) => u.username === name);
  if (!user) {
    throw new Error(
      'Sin conexión solo pueden entrar quienes tienen PIN y ya estaban guardados en este equipo',
    );
  }
  await checkPin(user, pin, now);
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    permissions: user.permissions,
  };
}

/**
 * Permiso de la ruta (el `authorize(...)` del servidor) de las acciones que van por la outbox. Sin
 * conexión, si quien usa el dispositivo no lo tiene, se pide la 🔑 antes de guardar la acción.
 */
const ROUTE_PERMISSIONS: [RegExp, string][] = [
  [/^PATCH \/bills\/[^/]+$/, 'bill.split'],
  [/^POST \/occupancies$/, 'table.open'],
  [/^POST \/occupancies\/[^/]+\/merge$/, 'table.merge'],
  [/^POST \/occupancies\/[^/]+\/move$/, 'table.move'],
  [/^POST \/occupancies\/[^/]+\/transfer$/, 'table.transfer_waiter'],
  [/^POST \/occupancies\/[^/]+\/bills$/, 'bill.split'],
  [/^POST \/bills\/move-items$/, 'bill.split'],
  [/^POST \/order-items\/[^/]+\/split$/, 'bill.split'],
  [/^POST \/orders$/, 'order.create'],
  [/^POST \/orders\/[^/]+\/deliver$/, 'order.deliver'],
  [/^POST \/order-items\/[^/]+\/cancel$/, 'order.cancel_sent'],
  [/^POST \/bills\/[^/]+\/precheck$/, 'bill.print_precheck'],
  [/^POST \/bills\/[^/]+\/pay$/, 'payment.register'],
  [/^POST \/bills\/[^/]+\/discounts$/, 'discount.apply'],
  [/^POST \/shifts\/[^/]+\/movements$/, 'cash.movement'],
  [/^POST \/shifts\/[^/]+\/close$/, 'cash.close_shift'],
];

export function routePermission(method: string, path: string): string | null {
  const route = `${method.toUpperCase()} ${path}`;
  return ROUTE_PERMISSIONS.find(([re]) => re.test(route))?.[1] ?? null;
}
