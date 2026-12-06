// Sesión del equipo y del usuario (ADR-008, Docs/03 §6).
// - Equipo: se registra solo al entrar (SC-74) y dura hasta que lo revoquen.
// - Sesión del usuario: token de 15 min que se refresca solo; vence tras 12 h sin actividad.
// Se guardan en localStorage para sobrevivir a recargas (SC-13).
// - Cambio de usuario (Docs/09 §7): el equipo guarda la sesión de cada quien que entró en él, para
//   enviar sus acciones pendientes con su propia sesión aunque ya esté otra persona. Sin conexión,
//   en caja o administración se entra con usuario + PIN contra el `pin_cache`: la sesión queda
//   provisional y se completa con el servidor al volver la conexión (SC-75).
import type {
  DeviceType,
  LoginDevice,
  LoginResponse,
  SessionResponse,
} from '@mise/shared/contracts/auth';
import { useSyncExternalStore } from 'react';
import { ApiError, apiFetch, configureApi } from '../api/index.js';

export {
  AuthorizationDialog,
  authorizationRequired,
  configureOfflineAuthorization,
  type OfflineAuthorization,
  useAuthorizationPrompt,
  type AuthorizationDialogProps,
  type AuthorizationRequest,
} from './AuthorizationDialog.js';

/** Equipo registrado al entrar (SC-74); el nombre se guarda solo en este equipo */
export type Device = Omit<LoginDevice, 'deviceToken'> & { deviceToken: string; name?: string };
export type Session = SessionResponse & {
  /** Cuándo se obtuvo el token de acceso (ms), para refrescarlo antes de que venza */
  obtainedAt?: number;
  /** Entró sin conexión: falta pedir la sesión al servidor con este usuario y PIN */
  provisional?: { username: string; pin: string };
};

/** Usuario guardado en el equipo para entrar sin conexión (del `pin_cache`) */
export interface OfflineUser {
  id: string;
  fullName: string;
  username: string;
  permissions: string[];
}

const DEVICE_KEY = 'mise.device';
const SESSION_KEY = 'mise.session';
const VAULT_KEY = 'mise.sessions';
type Vault = Record<string, Session>;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

function createSessionStore() {
  let device = read<Device>(DEVICE_KEY);
  let session = read<Session>(SESSION_KEY);
  let vault = read<Vault>(VAULT_KEY) ?? {};
  let refreshing: Promise<boolean> | null = null;
  /** ¿Quedan acciones de este usuario sin enviar? (lo configura core/offline) */
  let hasPendingFor: (userId: string) => boolean = () => false;
  const saveVault = (next: Vault) => {
    vault = next;
    write(VAULT_KEY, next);
  };
  const keep = (s: Session) => saveVault({ ...vault, [s.user.id]: s });
  const drop = (userId: string) => {
    const rest = { ...vault };
    delete rest[userId];
    saveVault(rest);
  };
  /** Pide la sesión de una entrada provisional; devuelve la sesión del servidor o null */
  async function completeEntry(entry: Session): Promise<Session | null> {
    if (!entry.provisional) return entry;
    try {
      const response = await apiFetch<LoginResponse>('/auth/pin', {
        method: 'POST',
        body: entry.provisional,
        headers: { Authorization: '' },
        skipRefresh: true,
      });
      const { device: next, ...rest } = response;
      if (next.deviceToken && device) store.setDevice({ ...device, deviceToken: next.deviceToken });
      const done: Session = { ...rest, obtainedAt: Date.now() };
      keep(done);
      return done;
    } catch {
      return null;
    }
  }
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());

  const store = {
    getDevice: () => device,
    getSession: () => session,

    setDevice(next: Device | null) {
      device = next;
      write(DEVICE_KEY, next);
      emit();
    },
    setSession(next: Session | null) {
      session = next;
      write(SESSION_KEY, next);
      if (next) keep(next);
      emit();
    },
    clearSession() {
      store.setSession(null);
    },
    /**
     * Guarda la sesión de login o PIN y el equipo (SC-74). El token del equipo solo llega la primera
     * vez; después se conserva el que ya está guardado.
     */
    setLogin({ device: next, ...rest }: LoginResponse) {
      const token =
        next.deviceToken ?? (device?.deviceId === next.deviceId ? device.deviceToken : undefined);
      if (token) store.setDevice({ ...next, deviceToken: token, name: device?.name });
      store.setSession({ ...rest, obtainedAt: Date.now() });
    },

    configurePendingCheck(check: (userId: string) => boolean) {
      hasPendingFor = check;
    },

    /**
     * Entra sin conexión con un usuario ya validado por PIN contra el `pin_cache`. Si ya entró antes
     * en este equipo, sigue su sesión guardada; si no, queda provisional hasta volver la conexión.
     */
    enterOffline(user: OfflineUser, pin: string) {
      const saved = vault[user.id];
      if (saved && !saved.provisional) {
        store.setSession(saved);
        return;
      }
      store.setSession({
        accessToken: '',
        refreshToken: '',
        expiresIn: 900,
        user: { id: user.id, fullName: user.fullName, username: user.username },
        permissions: user.permissions,
        branches: session?.branches ?? saved?.branches ?? [],
        obtainedAt: 0,
        provisional: { username: user.username, pin },
      });
    },

    /** Al volver la conexión: pide al servidor las sesiones de quienes entraron sin conexión. */
    async completeProvisional(): Promise<void> {
      for (const entry of Object.values(vault)) {
        if (!entry.provisional) continue;
        const done = await completeEntry(entry);
        if (done && session?.user.id === done.user.id) {
          session = done;
          write(SESSION_KEY, done);
          emit();
        }
      }
    },

    /**
     * Cabecera Authorization para enviar una acción de `userId` que no es quien usa el equipo ahora
     * (la hizo antes de cambiar de usuario). null: usar la sesión actual.
     */
    async authorizationFor(userId: string | null): Promise<string | null> {
      if (!userId || userId === session?.user.id) return null;
      let entry: Session | null = vault[userId] ?? null;
      if (!entry) return null;
      if (entry.provisional) entry = await completeEntry(entry);
      if (!entry) return null;
      const age = Date.now() - (entry.obtainedAt ?? 0);
      if (age > (entry.expiresIn - 60) * 1000) {
        try {
          const next = await apiFetch<Session>('/auth/refresh', {
            method: 'POST',
            body: { refreshToken: entry.refreshToken },
            skipRefresh: true,
          });
          entry = { ...next, obtainedAt: Date.now() };
          keep(entry);
        } catch {
          return null;
        }
      }
      return `Bearer ${entry.accessToken}`;
    },
    /** Vuelve a leer localStorage (pruebas y cambios en otra pestaña) */
    reset() {
      device = read<Device>(DEVICE_KEY);
      session = read<Session>(SESSION_KEY);
      vault = read<Vault>(VAULT_KEY) ?? {};
      refreshing = null;
      emit();
    },

    headers(): Record<string, string> {
      const h: Record<string, string> = {};
      if (session) h['Authorization'] = `Bearer ${session.accessToken}`;
      if (device) {
        h['X-Device-Id'] = device.deviceId;
        h['X-Device-Token'] = device.deviceToken;
        h['X-Branch-Id'] = device.branchId;
      }
      return h;
    },

    /** Un solo refresco a la vez aunque varias peticiones venzan juntas. */
    refresh(): Promise<boolean> {
      if (!session) return Promise.resolve(false);
      const current = session;
      // Entró sin conexión: en vez de refrescar se pide la sesión con su PIN. Si todavía no hay
      // red se queda como está (no se le saca)
      refreshing ??= (
        current.provisional
          ? completeEntry(current).then((done) => {
              if (!done) return false;
              store.setSession(done);
              return true;
            })
          : apiFetch<Session>('/auth/refresh', {
              method: 'POST',
              body: { refreshToken: current.refreshToken },
              skipRefresh: true,
            })
              .then((next) => {
                store.setSession({ ...next, obtainedAt: Date.now() });
                return true;
              })
              .catch((error: unknown) => {
                // Sin red no se cierra la sesión: se refresca al volver (Docs/09 §7)
                if (error instanceof ApiError && error.status > 0) {
                  drop(current.user.id);
                  store.clearSession();
                }
                return false;
              })
      ).finally(() => {
        refreshing = null;
      });
      return refreshing;
    },

    /**
     * Sale del equipo. Si quedan acciones suyas sin enviar (o es una sesión provisional), su sesión
     * se guarda para enviarlas después con su nombre; si no, se cierra también en el servidor.
     */
    async logout() {
      const current = session;
      store.clearSession();
      if (current && (current.provisional || hasPendingFor(current.user.id))) return;
      if (current) {
        drop(current.user.id);
        await apiFetch('/auth/logout', {
          method: 'POST',
          body: { refreshToken: current.refreshToken },
          headers: { Authorization: `Bearer ${current.accessToken}` },
          skipRefresh: true,
        }).catch(() => undefined);
      }
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

export const sessionStore = createSessionStore();

configureApi({
  getHeaders: () => sessionStore.headers(),
  onTokenExpired: () => sessionStore.refresh(),
});

export function useDevice(): Device | null {
  return useSyncExternalStore(
    (listener) => sessionStore.subscribe(listener),
    () => sessionStore.getDevice(),
    () => null,
  );
}

export function useSession(): Session | null {
  return useSyncExternalStore(
    (listener) => sessionStore.subscribe(listener),
    () => sessionStore.getSession(),
    () => null,
  );
}

export function hasPermission(session: Session | null, permission: string): boolean {
  return session?.permissions.includes(permission) ?? false;
}

/** Área inicial según el tipo del equipo, que sale del rol de quien entra (SC-74, Docs/06 §3.4). */
export function homePathFor(type: DeviceType): string {
  return { WAITER: '/mesero', CASH: '/caja', KDS: '/kds', ADMIN: '/admin' }[type];
}
