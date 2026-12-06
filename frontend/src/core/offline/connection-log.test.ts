import type { ConnectivityLogEntry } from '@mise/shared/contracts/sync';
import { describe, expect, it, vi } from 'vitest';
import { startConnectionLog } from './connection-log.js';
import type { Connectivity } from './connectivity.js';
import { metaStore } from './db.js';

describe('registro de cortes (Docs/09 §12)', () => {
  it('anota inicio, fin y el máximo de pendientes, y lo sube al volver', async () => {
    let status: Connectivity = 'online';
    let pending = 0;
    const listeners: ((n: Connectivity, b: Connectivity) => void)[] = [];
    const pendingListeners: (() => void)[] = [];
    let clock = new Date('2026-11-30T18:00:00.000Z');
    const uploaded: ConnectivityLogEntry[][] = [];
    startConnectionLog({
      pending: () => pending,
      subscribePending: (l) => {
        pendingListeners.push(l);
        return () => undefined;
      },
      subscribeConnectivity: (l) => listeners.push(l),
      current: () => status,
      upload: (logs) => {
        uploaded.push(logs);
        return Promise.resolve();
      },
      now: () => clock,
    });
    const change = (next: Connectivity) => {
      const before = status;
      status = next;
      listeners.forEach((l) => l(next, before));
    };
    change('offline');
    await vi.waitFor(async () => expect(await metaStore.get('connOpen')).toBeTruthy());
    for (const n of [2, 5, 3]) {
      pending = n;
      pendingListeners.forEach((l) => l());
    }
    clock = new Date('2026-11-30T18:12:30.000Z');
    await vi.waitFor(async () =>
      expect((await metaStore.get<ConnectivityLogEntry>('connOpen'))?.pendingOpsMax).toBe(5),
    );
    change('online');
    await vi.waitFor(() => expect(uploaded).toHaveLength(1));
    expect(uploaded[0]![0]).toMatchObject({
      offlineFrom: '2026-11-30T18:00:00.000Z',
      offlineTo: '2026-11-30T18:12:30.000Z',
      pendingOpsMax: 5,
    });
    await vi.waitFor(async () => expect(await metaStore.get('connLogs')).toEqual([]));
  });
});
