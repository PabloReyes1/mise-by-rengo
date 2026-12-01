// Cobrar una pre-cuenta tomada por QR (Docs/09 §6.2 y §6.5). Dueño: Deniscito.
// Sin conexión la caja no ve la cuenta del mesero: la toma del QR, cobra y guarda el cobro en el
// dispositivo. Cuando la cuenta aparece en el servidor (el celular del mesero ya subió lo suyo),
// el cobro se envía con `fromQr`; si no cuadra, el servidor deja el conflicto para el gerente.
// A las 24 h sin que aparezca, la copia se manda al gerente (QR_SIN_ORIGEN).
import type { Bill, PaymentMethod } from '@mise/shared/contracts/billing';
import type { Order } from '@mise/shared/contracts/orders';
import { QR_ORPHAN_HOURS, qrPrecuentaSchema, type QrPrecuenta } from '@mise/shared/contracts/sync';
import { newId } from '@mise/shared/domain/ids';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '../../../core/api/index.js';
import {
  OutboxRejectedError,
  qrCopyStore,
  runOperation,
  useConnectivity,
} from '../../../core/offline/index.js';

/** Métodos de pago (se guardan en el caché para cobrar sin conexión). */
export function usePaymentMethods() {
  return useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => apiFetch<PaymentMethod[]>('/payment-methods'),
    staleTime: 10 * 60_000,
    gcTime: 24 * 3_600_000,
  });
}

export interface QrPayment {
  id: string;
  methodId: string;
  methodName: string;
  amount: string;
  tendered?: string;
  reference?: string;
}

export type QrPrecheckStatus = 'ESPERANDO' | 'ENVIADO_GERENTE' | 'RECHAZADO';

export interface QrPrecheck {
  payload: QrPrecuenta;
  payment: QrPayment;
  paidAt: string;
  cashRegisterId: string;
  status: QrPrecheckStatus;
  error: string | null;
}

async function load(): Promise<QrPrecheck[]> {
  const rows = await qrCopyStore.list('P');
  return rows.flatMap((r) => {
    const payload = qrPrecuentaSchema.safeParse(r.payload);
    const local = r.local as Partial<QrPrecheck>;
    if (!payload.success || !local.payment || !local.cashRegisterId) return [];
    return [
      {
        payload: payload.data,
        payment: local.payment,
        paidAt: local.paidAt ?? new Date(r.receivedAt).toISOString(),
        cashRegisterId: local.cashRegisterId,
        status: local.status ?? 'ESPERANDO',
        error: local.error ?? null,
      },
    ];
  });
}

async function save(p: QrPrecheck, receivedAt = Date.now()): Promise<void> {
  const { payload, ...local } = p;
  await qrCopyStore.put({ id: payload.bill.id, kind: 'P', payload, receivedAt, local });
}

/** Un intento de subir el cobro. Devuelve el estado nuevo, o null si se envió y se borra. */
async function trySend(p: QrPrecheck, receivedAt: number): Promise<QrPrecheck | null> {
  const bill = p.payload.bill;
  let bills: Bill[];
  let orders: Order[];
  try {
    [bills, orders] = await Promise.all([
      apiFetch<Bill[]>(`/occupancies/${bill.occupancyId}/bills`),
      apiFetch<Order[]>(`/occupancies/${bill.occupancyId}/orders`),
    ]);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'NOT_FOUND') return p;
    bills = [];
    orders = [];
  }
  const current = bills.find((b) => b.id === bill.id);
  // La cuenta puede existir (se abrió con conexión) sin los ítems que el mesero envió después sin
  // conexión: se espera a que estén todos los de la pre-cuenta
  const onServer = new Set(orders.flatMap((o) => o.items.map((i) => i.id)));
  const complete = bill.items.every((i) => onServer.has(i.id));
  if (!current || !complete) {
    // Todavía no llega del celular del mesero; a las 24 h se manda al gerente
    if (Date.now() - receivedAt < QR_ORPHAN_HOURS * 3_600_000 || p.status !== 'ESPERANDO') return p;
    const res = await apiFetch<{ arrived: boolean }>('/sync/qr-orphans', {
      method: 'POST',
      body: { payload: p.payload },
    });
    return res.arrived ? p : { ...p, status: 'ENVIADO_GERENTE' };
  }
  try {
    await runOperation({
      type: 'bill.pay_qr',
      entityId: bill.id,
      method: 'POST',
      path: `/bills/${bill.id}/pay`,
      body: {
        tipAmount: '0.00',
        payments: [
          {
            id: p.payment.id,
            methodId: p.payment.methodId,
            amount: p.payment.amount,
            ...(p.payment.tendered ? { tendered: p.payment.tendered } : {}),
            ...(p.payment.reference ? { reference: p.payment.reference } : {}),
          },
        ],
        cashRegisterId: p.cashRegisterId,
        version: current.version,
        fromQr: { total: bill.total, itemIds: bill.items.map((i) => i.id) },
      },
      label: `Cobro por QR de ${bill.where} · ${bill.name}`,
    });
    return null;
  } catch (error) {
    if (error instanceof OutboxRejectedError) {
      // Carrera con el celular del mesero: se vuelve a intentar en la próxima revisión
      if (error.code === 'QR_ITEMS_PENDING') return p;
      return { ...p, status: 'RECHAZADO', error: error.message };
    }
    return p;
  }
}

/** Uno a la vez en toda la app (el hook se usa en más de una pantalla). */
const sending = { current: false };

/** Cobros por QR guardados en la caja y su envío cuando hay conexión. */
export function useQrPrechecks() {
  const [list, setList] = useState<QrPrecheck[]>([]);
  const connection = useConnectivity();
  const reload = useCallback(() => void load().then(setList), []);
  useEffect(reload, [reload]);

  const sync = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (const p of await load()) {
        if (p.status === 'RECHAZADO') continue;
        const received = (await qrCopyStore.get(p.payload.bill.id))?.receivedAt ?? Date.now();
        const next = await trySend(p, received).catch(() => p);
        if (next === null) await qrCopyStore.remove(p.payload.bill.id);
        else if (next !== p) await save(next, received);
      }
    } finally {
      sending.current = false;
      reload();
    }
  }, [reload]);

  // Al volver la conexión y cada minuto mientras haya cobros guardados
  useEffect(() => {
    if (connection === 'offline' || list.length === 0) return;
    void sync();
    const id = setInterval(() => void sync(), 60_000);
    return () => clearInterval(id);
  }, [connection, list.length, sync]);

  const add = useCallback(
    async (p: Omit<QrPrecheck, 'status' | 'error' | 'paidAt'>) => {
      await save({ ...p, paidAt: new Date().toISOString(), status: 'ESPERANDO', error: null });
      reload();
      if (connection !== 'offline') void sync();
    },
    [connection, reload, sync],
  );

  const dismiss = useCallback(
    async (billId: string) => {
      await qrCopyStore.remove(billId);
      reload();
    },
    [reload],
  );

  return { list, add, dismiss };
}

export const newPaymentId = newId;
