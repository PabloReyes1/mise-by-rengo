// Detección de conexión (Docs/09 §3.4). No se basa solo en navigator.onLine:
// - En línea: tiempo real conectado.
// - Inestable: sin tiempo real, pero /api/health responde.
// - Sin conexión: el navegador dice que no hay red, o /api/health falla 2 veces seguidas (4 s).
// Sin tiempo real se pregunta a /api/health cada 5 s (cada 15 s después de 2 min).
// Cada cambio se anota en el registro de cortes del dispositivo (Docs/09 §12, connection-log.ts).
import { useSyncExternalStore } from 'react';

export type Connectivity = 'online' | 'unstable' | 'offline';

export interface ConnectivityDeps {
  /** true si /api/health respondió bien antes de 4 s */
  health: () => Promise<boolean>;
  realtimeConnected: () => boolean;
  subscribeRealtime: (listener: () => void) => () => void;
  browserOnline: () => boolean;
  subscribeBrowser: (listener: () => void) => () => void;
  now?: () => number;
}

export function createConnectivity(deps: ConnectivityDeps) {
  const now = deps.now ?? Date.now;
  let status: Connectivity = 'online';
  let failures = 0;
  let disconnectedSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let started = false;
  const listeners = new Set<(status: Connectivity, previous: Connectivity) => void>();

  const compute = (): Connectivity => {
    if (!deps.browserOnline()) return 'offline';
    if (deps.realtimeConnected()) return 'online';
    return failures >= 2 ? 'offline' : 'unstable';
  };

  const update = () => {
    const next = compute();
    if (next === status) return;
    const previous = status;
    status = next;
    listeners.forEach((l) => l(next, previous));
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (deps.realtimeConnected()) {
      disconnectedSince = null;
      failures = 0;
      return;
    }
    disconnectedSince ??= now();
    const wait = now() - disconnectedSince > 120_000 ? 15_000 : 5_000;
    timer = setTimeout(() => void check(), wait);
  };

  const check = async () => {
    const ok = deps.browserOnline() && (await deps.health().catch(() => false));
    failures = ok ? 0 : failures + 1;
    update();
    schedule();
  };

  const onChange = () => {
    if (deps.realtimeConnected()) failures = 0;
    update();
    schedule();
    // Al perder el tiempo real se pregunta de inmediato, sin esperar los 5 s
    if (!deps.realtimeConnected()) void check();
  };

  return {
    start() {
      if (started) return;
      started = true;
      deps.subscribeRealtime(onChange);
      deps.subscribeBrowser(onChange);
      // Al abrir, el tiempo real tarda un momento en conectar: se le dan 3 s antes de revisar
      timer = setTimeout(onChange, 3_000);
    },
    get: () => status,
    subscribe(listener: (status: Connectivity, previous: Connectivity) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Solo pruebas */
    check,
    onChange,
  };
}

export type ConnectivityStore = ReturnType<typeof createConnectivity>;

export function useConnectivityOf(store: ConnectivityStore): Connectivity {
  return useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.get(),
    () => 'online',
  );
}
