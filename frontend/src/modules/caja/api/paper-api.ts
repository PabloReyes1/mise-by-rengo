// Captura de contingencia en papel (Docs/09 §10.2): al volver el sistema, el cajero pasa cada
// comanda del talonario. Con conexión: abre la ocupación con el número y la hora del papel, envía
// el pedido (entra ya entregado, no va a cocina) y, si se cobró, registra el cobro en esta caja.
// Cada paso usa ids fijos: si uno falla, reintentar retoma donde quedó sin duplicar.
import type { Bill } from '@mise/shared/contracts/billing';
import type { MenuResponse } from '@mise/shared/contracts/catalog';
import type { Occupancy } from '@mise/shared/contracts/floor';
import type { Order } from '@mise/shared/contracts/orders';
import { newId } from '@mise/shared/domain/ids';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../../core/api/index.js';

export function useMenuForCapture() {
  return useQuery({ queryKey: ['menu'], queryFn: () => apiFetch<MenuResponse>('/menu') });
}

/** Meseros para anotar quién atendió (los que tienen PIN, SC-36). */
export function useDeviceUsers() {
  return useQuery({
    queryKey: ['auth', 'device-users'],
    queryFn: () => apiFetch<{ id: string; fullName: string }[]>('/auth/device-users'),
  });
}

export interface PaperLine {
  key: string;
  productId: string;
  name: string;
  quantity: number;
  /** Precio por unidad anotado en el papel */
  unitPrice: string;
  note: string;
}

export interface PaperCapture {
  number: number;
  /** ISO, la hora anotada en el papel */
  at: string;
  orderTypeCode: 'MESA' | 'PARA_LLEVAR';
  place: string;
  waiterId: string | null;
  guests: number;
  lines: PaperLine[];
  /** null: no se cobró en papel; queda abierta para cobrarla en la caja */
  payment: { methodId: string; reference: string } | null;
  total: string;
}

/** Ids de una captura: se crean al abrir el formulario y se reutilizan al reintentar. */
export interface CaptureIds {
  occupancyId: string;
  billId: string;
  orderId: string;
  paymentId: string;
  itemIds: Record<string, string>;
}

export const newCaptureIds = (): CaptureIds => ({
  occupancyId: newId(),
  billId: newId(),
  orderId: newId(),
  paymentId: newId(),
  itemIds: {},
});

export const placeLabel = (c: Pick<PaperCapture, 'number' | 'orderTypeCode' | 'place'>) => {
  const where =
    c.orderTypeCode === 'MESA'
      ? `Mesa ${c.place.trim() || 'sin número'}`
      : c.place.trim() || 'Para llevar';
  return `${where} · papel Nº ${c.number}`.slice(0, 80);
};

export function useCapturePaper(cashRegisterId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ capture, ids }: { capture: PaperCapture; ids: CaptureIds }) => {
      const occupancy = await apiFetch<Occupancy>('/occupancies', {
        method: 'POST',
        body: {
          id: ids.occupancyId,
          billId: ids.billId,
          orderTypeCode: capture.orderTypeCode,
          guests: capture.guests,
          customerName: placeLabel(capture),
          ...(capture.waiterId ? { waiterId: capture.waiterId } : {}),
          paper: { number: capture.number, at: capture.at },
        },
      });
      const billId = occupancy.bills[0]!.id;
      await apiFetch<Order>('/orders', {
        method: 'POST',
        body: {
          id: ids.orderId,
          occupancyId: occupancy.id,
          clientSentAt: new Date().toISOString(),
          items: capture.lines.map((l) => {
            ids.itemIds[l.key] ??= newId();
            return {
              id: ids.itemIds[l.key],
              billId,
              productId: l.productId,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              ...(l.note.trim() ? { note: l.note.trim() } : {}),
            };
          }),
        },
      });
      if (!capture.payment) return { folio: null as string | null };
      const bill = (await apiFetch<Bill[]>(`/occupancies/${occupancy.id}/bills`)).find(
        (b) => b.id === billId,
      )!;
      if (bill.status === 'PAGADA') return { folio: bill.folio };
      const receipt = await apiFetch<{ bill: { folio: string | null } }>(`/bills/${billId}/pay`, {
        method: 'POST',
        body: {
          tipAmount: '0.00',
          version: bill.version,
          cashRegisterId,
          payments: [
            {
              id: ids.paymentId,
              methodId: capture.payment.methodId,
              amount: bill.total,
              ...(capture.payment.reference.trim()
                ? { reference: capture.payment.reference.trim() }
                : {}),
            },
          ],
        },
      });
      return { folio: receipt.bill.folio };
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['cash'] });
      void qc.invalidateQueries({ queryKey: ['occupancies'] });
      void qc.invalidateQueries({ queryKey: ['bills', 'today'] });
    },
  });
}
