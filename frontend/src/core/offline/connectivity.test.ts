import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectivity } from './connectivity.js';

function setup() {
  const state = { rt: true, browser: true, health: true };
  const rtListeners = new Set<() => void>();
  const store = createConnectivity({
    health: () => Promise.resolve(state.health),
    realtimeConnected: () => state.rt,
    subscribeRealtime: (l) => {
      rtListeners.add(l);
      return () => rtListeners.delete(l);
    },
    browserOnline: () => state.browser,
    subscribeBrowser: () => () => undefined,
  });
  store.start();
  const fire = () => rtListeners.forEach((l) => l());
  return { state, store, fire };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('detección de conexión (Docs/09 §3.4)', () => {
  it('con tiempo real está en línea', () => {
    const { store } = setup();
    expect(store.get()).toBe('online');
  });

  it('sin tiempo real pero con /api/health es Inestable; 2 fallos seguidos, Sin conexión', async () => {
    const { state, store, fire } = setup();
    state.rt = false;
    fire();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toBe('unstable');
    state.health = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.get()).toBe('unstable');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.get()).toBe('offline');
    // Vuelve el tiempo real
    state.rt = true;
    state.health = true;
    fire();
    expect(store.get()).toBe('online');
  });

  it('si el navegador dice que no hay red, Sin conexión de inmediato', async () => {
    const { state, store, fire } = setup();
    state.browser = false;
    state.rt = false;
    fire();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toBe('offline');
  });

  it('avisa cada cambio con el estado anterior', async () => {
    const { state, store, fire } = setup();
    const seen: string[] = [];
    store.subscribe((now, before) => seen.push(`${before}>${now}`));
    state.browser = false;
    state.rt = false;
    fire();
    await vi.advanceTimersByTimeAsync(0);
    state.browser = true;
    state.rt = true;
    fire();
    expect(seen).toEqual(['online>offline', 'offline>online']);
  });
});
