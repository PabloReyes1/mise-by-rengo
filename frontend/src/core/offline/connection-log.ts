// Registro de cortes de conexión del dispositivo (Docs/09 §12, RPT-061): inicio, fin, red y el
// máximo de acciones guardadas. Se guarda en el dispositivo y se sube al volver la conexión.
import type { ConnectivityLogEntry } from '@mise/shared/contracts/sync';
import { newId } from '@mise/shared/domain/ids';
import { apiFetch } from '../api/index.js';
import type { Connectivity } from './connectivity.js';
import { metaStore } from './db.js';

const OPEN = 'connOpen';
const DONE = 'connLogs';

export interface ConnectionLogDeps {
  pending: () => number;
  subscribePending: (listener: () => void) => () => void;
  subscribeConnectivity: (listener: (now: Connectivity, before: Connectivity) => void) => void;
  current: () => Connectivity;
  upload?: (logs: ConnectivityLogEntry[]) => Promise<void>;
  now?: () => Date;
}

const networkType = () =>
  (navigator as Navigator & { connection?: { effectiveType?: string } }).connection
    ?.effectiveType ?? null;

const defaultUpload = (logs: ConnectivityLogEntry[]) =>
  apiFetch<void>('/sync/connectivity-logs', { method: 'POST', body: { logs } });

export function startConnectionLog(deps: ConnectionLogDeps) {
  const now = deps.now ?? (() => new Date());
  const upload = deps.upload ?? defaultUpload;

  const flush = async () => {
    const logs = (await metaStore.get<ConnectivityLogEntry[]>(DONE)) ?? [];
    if (logs.length === 0) return;
    try {
      await upload(logs.slice(0, 100));
      const rest = ((await metaStore.get<ConnectivityLogEntry[]>(DONE)) ?? []).filter(
        (l) => !logs.slice(0, 100).some((x) => x.id === l.id),
      );
      await metaStore.set(DONE, rest);
    } catch {
      // Se reintenta en la próxima reconexión
    }
  };

  const open = async () => {
    if (await metaStore.get(OPEN)) return;
    const entry: ConnectivityLogEntry = {
      id: newId(),
      offlineFrom: now().toISOString(),
      offlineTo: now().toISOString(),
      pendingOpsMax: deps.pending(),
      networkType: networkType(),
    };
    await metaStore.set(OPEN, entry);
  };

  const close = async () => {
    const entry = await metaStore.get<ConnectivityLogEntry>(OPEN);
    if (!entry) return;
    await metaStore.set(OPEN, null);
    await metaStore.update<ConnectivityLogEntry[]>(DONE, (list) => [
      ...(list ?? []),
      { ...entry, offlineTo: now().toISOString() },
    ]);
  };

  deps.subscribePending(() => {
    const n = deps.pending();
    void metaStore.update<ConnectivityLogEntry | null>(OPEN, (entry) =>
      entry ? { ...entry, pendingOpsMax: Math.max(entry.pendingOpsMax, n) } : null,
    );
  });

  deps.subscribeConnectivity((current, before) => {
    if (current === 'offline' && before !== 'offline') void open();
    if (current !== 'offline' && before === 'offline') void close().then(flush);
  });

  // La app se cerró sin conexión: el corte termina al abrirla con conexión
  if (deps.current() !== 'offline') void close().then(flush);
  return { flush };
}
