// core/offline: outbox y base local (Docs/09). Dueño: Pablito.
// Los módulos encolan sus acciones con submitOperation; nunca llaman a apiFetch para cambiar estado.
import { newId } from '@mise/shared/domain/ids';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { ApiError, apiFetch } from '../api/index.js';
import { configureOfflineAuthorization, sessionStore } from '../session/index.js';
import { startConnectionLog } from './connection-log.js';
import { createConnectivity, useConnectivityOf, type Connectivity } from './connectivity.js';
import { dexieStore, requestPersistentStorage } from './db.js';
import { refreshOfflineKeys } from './qr/index.js';
import {
  offlineAuthorizers,
  refreshPinCache,
  routePermission,
  verifyOfflinePin,
} from './pin-cache.js';
import { realtime } from '../realtime/index.js';
import type { SyncPushResponse } from '@mise/shared/contracts/sync';

export { draftStore, qrCopyStore, type QrCopyRecord } from './db.js';
export { nextTempFolio } from './folio.js';
export { createConnectivity, type Connectivity } from './connectivity.js';
export * from './qr/index.js';
import {
  createOutbox,
  onDrained,
  OutboxRejectedError,
  type NewOutboxOp,
  type OutboxOp,
  type OutboxSnapshot,
  type SendResult,
} from './outbox.js';

export { canEnterOffline, verifyOfflineLogin } from './pin-cache.js';
export {
  backoffMs,
  createOutbox,
  memoryStore,
  onDrained,
  OutboxRejectedError,
  type Outbox,
  type OutboxOp,
  type OutboxSnapshot,
} from './outbox.js';

/**
 * Errores que se reintentan (bloquean la cola): sin conexión, sesión vencida (hay que volver a
 * entrar), licencia, versión, límite de intentos y errores del servidor. Los demás son de negocio.
 */
const RETRY_STATUS = new Set([0, 401, 402, 408, 426, 429]);
/**
 * Con estado que se reintenta, pero son rechazo de negocio: un PIN 🔑 incorrecto (401) no se
 * arregla reintentando y trabaría la cola con el PIN guardado (SC-45).
 */
const REJECT_CODES = new Set(['PIN_INVALID']);

export function classify(error: unknown): SendResult {
  if (error instanceof ApiError) {
    const e = { code: error.code, message: error.message, details: error.details };
    const retry =
      !REJECT_CODES.has(error.code) && (RETRY_STATUS.has(error.status) || error.status >= 500);
    return { ok: false, retry, error: e };
  }
  return {
    ok: false,
    retry: true,
    error: { code: 'UNKNOWN', message: error instanceof Error ? error.message : 'Error' },
  };
}

async function sendOverRest(op: OutboxOp): Promise<SendResult> {
  try {
    const auth = await sessionStore.authorizationFor(op.userId);
    const data = await apiFetch(op.path, {
      method: op.method,
      body: op.body,
      headers: { 'Idempotency-Key': op.idempotencyKey, ...(auth ? { Authorization: auth } : {}) },
    });
    return { ok: true, data };
  } catch (error) {
    return classify(error);
  }
}

/** Varias acciones en un lote por POST /api/sync/push (Docs/09 §4.2 regla 4). */
async function sendOverPush(ops: OutboxOp[]): Promise<(SendResult | null)[]> {
  try {
    // Un lote es siempre de una sola persona (outbox.readyRun)
    const auth = await sessionStore.authorizationFor(ops[0]?.userId ?? null);
    const { results } = await apiFetch<SyncPushResponse>('/sync/push', {
      method: 'POST',
      ...(auth ? { headers: { Authorization: auth } } : {}),
      body: {
        operations: ops.map((op) => ({
          idempotencyKey: op.idempotencyKey,
          method: op.method,
          path: op.path,
          ...(op.body === undefined ? {} : { body: op.body }),
          entityId: op.entityId,
          clientCreatedAt: op.clientCreatedAt,
        })),
      },
    });
    return ops.map((op): SendResult | null => {
      const r = results.find((x) => x.idempotencyKey === op.idempotencyKey);
      if (!r || r.result === 'NO_PROCESADA') return null;
      if (r.result === 'APLICADA' || r.result === 'DUPLICADA') return { ok: true, data: r.body };
      const e = (r.body as { error?: { code?: string; message?: string; details?: unknown } })
        ?.error;
      const error = {
        code: e?.code ?? 'UNKNOWN',
        message: e?.message ?? 'Error',
        ...(e?.details === undefined ? {} : { details: e.details }),
      };
      return r.result === 'REINTENTAR'
        ? { ok: false, retry: true, error }
        : { ok: false, retry: false, error };
    });
  } catch (error) {
    // El lote no llegó: la primera espera la red y el resto va después, en orden
    return [classify(error), ...ops.slice(1).map(() => null)];
  }
}

export const outbox = createOutbox({
  store: dexieStore(),
  send: sendOverRest,
  sendBatch: sendOverPush,
});

/** Conexión del dispositivo (Docs/09 §3.4): En línea, Inestable o Sin conexión. */
export const connectivity = createConnectivity({
  health: () =>
    fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(4_000) }).then(
      (r) => r.ok,
    ),
  realtimeConnected: () => realtime.isConnected(),
  subscribeRealtime: (l) => realtime.subscribeStatus(l),
  browserOnline: () => navigator.onLine,
  subscribeBrowser: (l) => {
    window.addEventListener('online', l);
    window.addEventListener('offline', l);
    return () => {
      window.removeEventListener('online', l);
      window.removeEventListener('offline', l);
    };
  },
});

export function useConnectivity(): Connectivity {
  return useConnectivityOf(connectivity);
}

function isOffline(): boolean {
  return (
    connectivity.get() === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine)
  );
}

// Al salir, la sesión de quien todavía tiene acciones sin enviar se guarda para enviarlas a su nombre
sessionStore.configurePendingCheck((userId) =>
  outbox.getSnapshot().pending.some((o) => o.userId === userId),
);

configureOfflineAuthorization({
  offline: isOffline,
  users: offlineAuthorizers,
  verify: verifyOfflinePin,
});

let started = false;

/** Arranca la cola una sola vez: envía lo que quedó de la sesión anterior y escucha la red. */
export function startOutbox(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  requestPersistentStorage();
  void outbox.flush();
  connectivity.start();
  // Registro de cortes (Docs/09 §12)
  startConnectionLog({
    pending: () => outbox.getSnapshot().pending.length,
    subscribePending: (l) => outbox.subscribe(l),
    subscribeConnectivity: (l) => connectivity.subscribe(l),
    current: () => connectivity.get(),
  });
  // Llaves de los QR (Docs/09 §6.5): al abrir y cada vez que vuelve la conexión
  // y los PIN para la 🔑 sin conexión en las cajas (Docs/09 §7)
  void refreshOfflineKeys();
  void refreshPinCache();
  sessionStore.subscribe(() => {
    void refreshOfflineKeys();
    void refreshPinCache();
  });
  setInterval(() => {
    void refreshOfflineKeys();
    void refreshPinCache();
  }, 3_600_000);
  connectivity.subscribe((now, before) => {
    if (now === 'online' && before !== 'online') {
      void refreshOfflineKeys();
      void refreshPinCache();
      // Docs/09 §4.2 regla 7: primero se envía lo pendiente y después se trae lo que cambió
      void sessionStore
        .completeProvisional()
        .then(() => outbox.retryNow())
        .then(() => realtime.pull());
    }
  });
  window.addEventListener('online', () => void outbox.retryNow());
  // Docs/09 §9: avisar antes de cerrar con acciones sin enviar
  window.addEventListener('beforeunload', (event) => {
    if (outbox.getSnapshot().pending.length > 0) event.preventDefault();
  });
}

/**
 * Encola una acción operativa y devuelve su resultado: se cumple cuando el servidor la aplica,
 * falla con OutboxRejectedError si la rechaza y, sin conexión, espera a que vuelva.
 */
export async function submitOperation<T>(
  input: Omit<NewOutboxOp, 'idempotencyKey' | 'userId' | 'deviceId'>,
): Promise<T> {
  startOutbox();
  const { result } = await outbox.enqueue<T>({
    ...input,
    idempotencyKey: newId(),
    userId: sessionStore.getSession()?.user.id ?? null,
    deviceId: sessionStore.getDevice()?.deviceId ?? null,
  });
  return result;
}

/**
 * `queued` puede traer `data`: la versión local que armó el módulo para seguir trabajando sin
 * conexión (ej. la mesa abierta), hasta que el servidor confirme (Docs/09 §4).
 */
export type OperationOutcome<T> = { status: 'applied'; data: T } | { status: 'queued'; data?: T };

/**
 * Como submitOperation, pero no se queda esperando sin conexión: devuelve `queued` en cuanto el
 * primer intento falla por la red (la acción sigue en la cola y se envía sola al volver).
 * Si el servidor la rechaza, lanza OutboxRejectedError.
 */
export async function runOperation<T>(
  input: Omit<NewOutboxOp, 'idempotencyKey' | 'userId' | 'deviceId'>,
): Promise<OperationOutcome<T>> {
  startOutbox();
  // Sin conexión el servidor no puede pedir la 🔑: si falta el permiso de la ruta, se pide aquí
  // antes de guardar la acción (Docs/09 §7) y la pantalla abre la ventana como si viniera del servidor
  const permission = routePermission(input.method, input.path);
  const body = input.body as { authorization?: unknown } | undefined;
  if (
    permission &&
    isOffline() &&
    !body?.authorization &&
    !sessionStore.getSession()?.permissions.includes(permission)
  ) {
    throw new OutboxRejectedError({
      code: 'AUTHORIZATION_REQUIRED',
      message: 'Esta acción requiere autorización',
      details: { permission },
    });
  }
  const { seq, result } = await outbox.enqueue<T>({
    ...input,
    idempotencyKey: newId(),
    userId: sessionStore.getSession()?.user.id ?? null,
    deviceId: sessionStore.getDevice()?.deviceId ?? null,
  });
  let unsubscribe = () => {};
  const queued = new Promise<OperationOutcome<T>>((resolve) => {
    const check = () => {
      const pending = outbox.getSnapshot().pending;
      const op = pending.find((o) => o.seq === seq);
      if (!op) return;
      // Ya falló por la red, o espera detrás de otra que falló (la cola va en orden), o no hay red:
      // queda guardada y la pantalla sigue (antes se quedaba esperando su propio intento)
      const blockedBehind = pending.some((o) => o.seq < seq && o.attempts > 0);
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (op.attempts > 0 || blockedBehind || offline) resolve({ status: 'queued' });
    };
    unsubscribe = outbox.subscribe(check);
    check();
  });
  try {
    return await Promise.race([
      result.then((data): OperationOutcome<T> => ({ status: 'applied', data })),
      queued,
    ]);
  } catch (error) {
    // Rechazada mientras la pantalla esperaba: la pantalla muestra el error, así que sale de la
    // cola. Si quedara como RECHAZADA, el reintento con 🔑 (misma entidad) se rechazaría como
    // dependiente. Las que se rechazan después de quedar guardadas siguen en la lista (SC-45).
    if (error instanceof OutboxRejectedError) await outbox.dismiss(seq);
    throw error;
  } finally {
    unsubscribe();
  }
}

export function useOutbox(): OutboxSnapshot {
  startOutbox();
  return useSyncExternalStore(
    (listener) => outbox.subscribe(listener),
    () => outbox.getSnapshot(),
    () => outbox.getSnapshot(),
  );
}

/**
 * Cuando termina de enviarse lo guardado sin conexión, vuelve a leer lo que está en pantalla
 * (mesa, pedidos, cuentas): el folio definitivo reemplaza al temporal sin recargar (SC-103).
 * No depende del tiempo real: un equipo que hizo todo sin internet no tiene eventos que pedir.
 */
export function useRefetchWhenSynced(): void {
  const qc = useQueryClient();
  useEffect(() => onDrained(outbox, () => void qc.invalidateQueries()), [qc]);
}
