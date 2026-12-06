// Cola y acciones del KDS (Docs/08 §2.6). Dueño: Deniscito.
// Las acciones van por la outbox (Docs/09 §4.3: "KDS: aceptar/listo ✅ sobre pedidos que ya
// tenía"): sin conexión se ven al momento y se envían al volver. Los pedidos que cocina recibe por
// QR viven en el dispositivo hasta que llega el original (Docs/09 §6.5, hooks/kds-offline.ts).
import type { KdsOrder } from '@mise/shared/contracts/kitchen';
import { QR_ORPHAN_HOURS, qrComandaSchema, type QrComanda } from '@mise/shared/contracts/sync';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../../core/api/index.js';
import { qrCopyStore, runOperation } from '../../../core/offline/index.js';
import { realtime } from '../../../core/realtime/index.js';
import {
  applyAction,
  applyToCopy,
  copyToKdsOrder,
  NEW_COPY,
  reconcileActions,
  type CopyState,
  type KdsAction,
  type KdsView,
} from '../hooks/kds-offline.js';

export const KDS_KEY = ['kds', 'orders'] as const;

/** Respaldo por si se pierde el tiempo real: cada 60 s con él, cada 10 s sin él. */
const poll = () => (realtime.isConnected() ? 60_000 : 10_000);

export function useKdsOrders() {
  return useQuery({
    queryKey: KDS_KEY,
    queryFn: () => apiFetch<KdsOrder[]>('/kds/orders'),
    refetchInterval: poll,
  });
}

function pathOf(a: KdsAction): string {
  if (a.kind === 'itemReady') return `/order-items/${a.itemId}/ready`;
  return `/orders/${a.orderId}/${a.kind}`;
}
const LABEL: Record<KdsAction['kind'], string> = {
  accept: 'Aceptar pedido',
  ready: 'Pedido listo',
  recall: 'Regresar a preparación',
  itemReady: 'Ítem listo',
};

/** Encola la acción; con conexión responde el pedido del servidor, sin ella null. */
async function sendAction(action: KdsAction): Promise<KdsOrder | null> {
  const outcome = await runOperation<KdsOrder>({
    type: `kds.${action.kind}`,
    // En orden por pedido: si aceptar se rechaza, "listo" del mismo pedido tampoco va
    entityId: action.orderId,
    method: 'POST',
    path: pathOf(action),
    body: {},
    label: LABEL[action.kind],
  });
  return outcome.status === 'applied' ? outcome.data : null;
}

/** Una acción del KDS sobre un pedido del servidor; sin conexión se ve al momento. */
export function useKdsAction() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: sendAction,
    onMutate: (action) => {
      qc.setQueryData<KdsOrder[]>(KDS_KEY, (list) =>
        list?.map((o) =>
          o.id === action.orderId ? applyAction(o, action, new Date().toISOString()) : o,
        ),
      );
    },
    onSuccess: (order) => {
      if (!order) return;
      qc.setQueryData<KdsOrder[]>(KDS_KEY, (list) =>
        list?.map((o) => (o.id === order.id ? order : o)),
      );
    },
    onError: () => void qc.invalidateQueries({ queryKey: KDS_KEY }),
  });
}

// ---------------------------------------------------------------------------
// Copias por QR
// ---------------------------------------------------------------------------

interface Copy {
  payload: QrComanda;
  state: CopyState;
  receivedAt: number;
}

async function loadCopies(): Promise<Copy[]> {
  const records = await qrCopyStore.list('K');
  return records.flatMap((r) => {
    const payload = qrComandaSchema.safeParse(r.payload);
    if (!payload.success) return [];
    return [
      {
        payload: payload.data,
        state: { ...NEW_COPY, ...(r.local as Partial<CopyState>) },
        receivedAt: r.receivedAt,
      },
    ];
  });
}

async function saveCopy(c: Omit<Copy, 'receivedAt'>): Promise<void> {
  const previous = await qrCopyStore.get(c.payload.order.id);
  await qrCopyStore.put({
    id: c.payload.order.id,
    kind: 'K',
    payload: c.payload,
    receivedAt: previous?.receivedAt ?? Date.now(),
    local: { ...c.state },
  });
}

/**
 * Pedidos recibidos por QR que todavía no llegan del servidor. Cuando el original aparece en la
 * cola, se envía lo que cocina hizo con la copia y la copia se borra.
 */
export function useQrCopies(server: KdsOrder[] | undefined) {
  const [copies, setCopies] = useState<Copy[]>([]);
  // Copias que se están poniendo al día (el efecto puede volver a correr mientras tanto)
  const syncing = useRef(new Set<string>());
  const reload = useCallback(() => void loadCopies().then(setCopies), []);
  useEffect(reload, [reload]);

  // Llegó el original: se pone al día y se borra la copia
  useEffect(() => {
    if (!server) return;
    const arrived = copies.filter(
      (c) =>
        server.some((o) => o.id === c.payload.order.id) && !syncing.current.has(c.payload.order.id),
    );
    if (arrived.length === 0) return;
    arrived.forEach((c) => syncing.current.add(c.payload.order.id));
    void (async () => {
      for (const c of arrived) {
        const original = server.find((o) => o.id === c.payload.order.id)!;
        for (const action of reconcileActions(c.state, original)) {
          await sendAction(action).catch(() => undefined);
        }
        await qrCopyStore.remove(c.payload.order.id);
        syncing.current.delete(c.payload.order.id);
      }
      reload();
    })();
  }, [server, copies, reload]);

  // A las 24 h sin original, la copia se manda al gerente (QR_SIN_ORIGEN) y sale de la pantalla
  useEffect(() => {
    const check = async () => {
      const old = copies.filter((c) => Date.now() - c.receivedAt > QR_ORPHAN_HOURS * 3_600_000);
      for (const c of old) {
        try {
          const res = await apiFetch<{ arrived: boolean }>('/sync/qr-orphans', {
            method: 'POST',
            body: { payload: c.payload },
          });
          if (!res.arrived) await qrCopyStore.remove(c.payload.order.id);
        } catch {
          // Sin conexión: se intenta en la próxima revisión
        }
      }
      if (old.length) reload();
    };
    void check();
    const id = setInterval(() => void check(), 10 * 60_000);
    return () => clearInterval(id);
  }, [copies, reload]);

  /** Guarda una copia escaneada. Escanear de nuevo la misma ronda no borra lo que cocina hizo. */
  const add = useCallback(
    async (payload: QrComanda) => {
      const existing = copies.find((c) => c.payload.order.id === payload.order.id);
      await saveCopy({ payload, state: existing?.state ?? NEW_COPY });
      reload();
    },
    [copies, reload],
  );

  const act = useCallback(
    async (action: KdsAction) => {
      const c = copies.find((x) => x.payload.order.id === action.orderId);
      if (!c) return;
      const ids = c.payload.order.items.map((i) => i.id);
      await saveCopy({ ...c, state: applyToCopy(c.state, action, new Date().toISOString(), ids) });
      reload();
    },
    [copies, reload],
  );

  const views: KdsView[] = copies.map((c) => copyToKdsOrder(c.payload, c.state));
  return { views, add, act };
}
