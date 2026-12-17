// Administración › Facturas (Docs/22 §5.5, §6).
import type {
  ContingencyPeriod,
  CreditNoteRequest,
  FelStatus,
  InvoiceRow,
} from '@mise/shared/contracts/fel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../../core/api/index.js';

const FEL_KEY = ['fel'] as const;

export function useFelStatus() {
  return useQuery({
    queryKey: [...FEL_KEY, 'status'],
    queryFn: () => apiFetch<FelStatus>('/fel/status'),
  });
}

export function useInvoices(filter: { from: string; to: string; status: string }) {
  const q = new URLSearchParams({ from: filter.from, to: filter.to });
  if (filter.status) q.set('status', filter.status);
  return useQuery({
    queryKey: [...FEL_KEY, 'invoices', filter],
    queryFn: () => apiFetch<InvoiceRow[]>(`/fel/invoices?${q.toString()}`),
  });
}

export function useContingencies() {
  return useQuery({
    queryKey: [...FEL_KEY, 'contingencies'],
    queryFn: () => apiFetch<ContingencyPeriod[]>('/fel/contingencies'),
  });
}

type Outcome = { status: string; error: string | null };

/** Acciones sobre una factura; al terminar se vuelve a leer todo FEL. */
export function useFelAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      a:
        | { kind: 'certify'; id: string }
        | { kind: 'void'; id: string; reason: string }
        | { kind: 'reissue'; id: string; receiverId: string; receiverName?: string }
        | ({ kind: 'credit'; id: string } & CreditNoteRequest)
        | { kind: 'notified'; invoiceIds: string[] }
        | { kind: 'test' },
    ): Promise<Outcome | { ok: boolean; message?: string } | { updated: number }> => {
      switch (a.kind) {
        case 'certify':
          return apiFetch(`/fel/invoices/${a.id}/certify`, { method: 'POST', body: {} });
        case 'void':
          return apiFetch(`/fel/invoices/${a.id}/void`, {
            method: 'POST',
            body: { reason: a.reason },
          });
        case 'reissue': {
          const { kind: _k, id, ...body } = a;
          return apiFetch(`/fel/invoices/${id}/reissue`, { method: 'POST', body });
        }
        case 'credit': {
          const { kind: _k, id, ...body } = a;
          return apiFetch(`/fel/invoices/${id}/credit-note`, { method: 'POST', body });
        }
        case 'notified':
          return apiFetch('/fel/contingencies/notified', {
            method: 'POST',
            body: { invoiceIds: a.invoiceIds },
          });
        case 'test':
          return apiFetch('/fel/test', { method: 'POST', body: {} });
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: FEL_KEY }),
  });
}
