// Cuentas de hoy en la caja (Docs/05 paso 14, H3 #20): reabrir una cuenta pagada en efectivo
// (motivo y 🔑 si hace falta) y cobrar de nuevo las reabiertas. Reasignado a Deniscito.
// Rediseño 2026-12-06 (Docs/18 §6c): reabiertas junto a "Por cobrar"; pagadas plegadas con buscador.
import type { PaidBillSummary } from '@mise/shared/contracts/billing';
import { sumMoney } from '@mise/shared/domain/billing';
import { ChevronDown, CircleAlert, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../../core/api/index.js';
import { useRegional } from '../../../core/config/index.js';
import { formatMoney, formatTime } from '../../../core/format/index.js';
import { authorizationRequired, useAuthorizationPrompt } from '../../../core/session/index.js';
import { Badge, Button, cx, Modal, Select, TextInput } from '../../../core/ui/index.js';
import { useReopenBill, useReopenReasons, useTodayBills } from '../api/cash-api.js';
import { matchesBillSearch } from '../hooks/caja-view.js';

/** Cuentas reabiertas pendientes de cobrar: van con "Por cobrar" porque piden acción. */
export function ReopenedBills({ cashRegisterId }: { cashRegisterId: string }) {
  const regional = useRegional();
  const today = useTodayBills();
  const reopened = today.data?.reopened ?? [];
  if (reopened.length === 0) return null;
  return (
    <section aria-labelledby="reabiertas-title" className="flex flex-col gap-2">
      <h3 id="reabiertas-title" className="text-lg font-bold">
        Cuentas reabiertas{' '}
        <span className="font-semibold text-secondary tabular">({reopened.length})</span>
      </h3>
      <ul className="flex flex-col gap-2">
        {reopened.map((b) => (
          <li
            key={b.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md border border-accent bg-background p-3"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <span className="truncate text-base font-bold">
                {b.where} · {b.name}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-sm text-secondary">
                <Badge tone="neutral">
                  <span className="inline-flex items-center gap-1">
                    <RotateCcw aria-hidden className="size-3.5" />
                    Reabierta
                  </span>
                </Badge>
                {b.folio ? `Folio #${b.folio}` : ''}
              </span>
            </span>
            <span className="flex flex-col items-end gap-2">
              <span className="text-lg font-bold tabular">{formatMoney(b.total, regional)}</span>
              <Link
                to={`/mesero/ocupacion/${b.occupancyId}/cuentas`}
                state={{ cashRegisterId }}
                className="inline-flex min-h-12 items-center rounded-md bg-primary px-4 font-semibold text-white no-underline hover:bg-primary/90"
              >
                Corregir y cobrar
              </Link>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Pagadas hoy: plegada por defecto, con buscador por folio o mesa (Docs/18 §6c, Caja). */
export function PaidToday({ cashRegisterId }: { cashRegisterId: string }) {
  const regional = useRegional();
  const today = useTodayBills();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [reopening, setReopening] = useState<PaidBillSummary | null>(null);
  const paid = today.data?.paid ?? [];
  const shown = paid.filter((b) => matchesBillSearch(b, query));
  const total = sumMoney(paid.map((b) => b.total));
  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="pagadas-hoy"
        onClick={() => setOpen(!open)}
        className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md py-2 border border-secondary bg-background px-4 text-left hover:bg-surface"
      >
        <span className="flex shrink-0 items-center gap-2 text-lg font-bold whitespace-nowrap">
          <ChevronDown
            aria-hidden
            className={cx(
              'size-5 shrink-0 transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
          Pagadas hoy
        </span>
        <span className="text-base whitespace-nowrap text-secondary tabular">
          {paid.length} {paid.length === 1 ? 'cuenta' : 'cuentas'} · {formatMoney(total, regional)}
        </span>
      </button>
      {open && (
        <div id="pagadas-hoy" className="flex flex-col gap-3">
          {paid.length === 0 ? (
            <p className="text-base text-secondary">
              Todavía no hay cobros hoy. Cada cuenta que cobres aparece aquí con su folio.
            </p>
          ) : (
            <>
              <TextInput
                label="Buscar por folio o mesa"
                type="search"
                inputMode="search"
                autoComplete="off"
                placeholder="Ej. 516 o Mesa 4"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {shown.length === 0 && (
                <p role="status" className="text-base text-secondary">
                  Ninguna cuenta coincide con “{query.trim()}”.
                </p>
              )}
              <ul className="flex flex-col divide-y divide-accent border-y border-accent">
                {shown.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span className="flex min-w-0 flex-col">
                      <span className="font-semibold">
                        <span className="tabular">#{b.folio}</span> · {b.where} · {b.name}
                      </span>
                      <span className="text-sm text-secondary">
                        {b.paidAt ? formatTime(b.paidAt, regional) : ''} ·{' '}
                        <span className="tabular">{formatMoney(b.total, regional)}</span>
                        {b.cashOnly ? '' : ' · no se reabre (no fue en efectivo)'}
                      </span>
                    </span>
                    {b.cashOnly && (
                      <Button
                        variant="outline"
                        icon={<RotateCcw />}
                        onClick={() => setReopening(b)}
                      >
                        Reabrir
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <Modal open={reopening !== null} onClose={() => setReopening(null)} title="Reabrir cuenta">
        {reopening && (
          <ReopenForm
            bill={reopening}
            cashRegisterId={cashRegisterId}
            onDone={() => setReopening(null)}
          />
        )}
      </Modal>
    </section>
  );
}

function ReopenForm({
  bill,
  cashRegisterId,
  onDone,
}: {
  bill: PaidBillSummary;
  cashRegisterId: string;
  onDone: () => void;
}) {
  const reasons = useReopenReasons();
  const reopen = useReopenBill();
  const { prompt, dialog } = useAuthorizationPrompt();
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const input = {
    billId: bill.id,
    reasonId,
    cashRegisterId,
    version: bill.version,
    ...(note.trim() ? { note: note.trim() } : {}),
  };
  return (
    <>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!reasonId) return;
          reopen.mutate(input, {
            onSuccess: onDone,
            onError: (error) => {
              const permission = authorizationRequired(error);
              if (!permission) return;
              reopen.reset();
              prompt(
                { permission, actionLabel: `Reabrir ${bill.where} · ${bill.name}` },
                async (authorization) => {
                  await reopen.mutateAsync({ ...input, authorization });
                  onDone();
                },
              );
            },
          });
        }}
      >
        <p className="text-base">
          Los pagos en efectivo se revierten y sale un reverso del turno abierto de esta caja.
          Después se corrige la cuenta y se cobra de nuevo con recibo nuevo.
        </p>
        <Select
          label="Motivo"
          value={reasonId}
          options={[
            { value: '', label: 'Elige el motivo' },
            ...(reasons.data ?? []).map((r) => ({ value: r.id, label: r.name })),
          ]}
          onChange={(e) => setReasonId(e.target.value)}
        />
        <TextInput
          label="Nota (opcional)"
          value={note}
          maxLength={140}
          onChange={(e) => setNote(e.target.value)}
        />
        {reopen.error && (
          <p role="alert" className="flex items-start gap-2 text-base">
            <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
            {reopen.error instanceof ApiError ? reopen.error.message : 'No se pudo reabrir'}
          </p>
        )}
        <Button type="submit" variant="danger" disabled={!reasonId} loading={reopen.isPending}>
          Reabrir cuenta
        </Button>
      </form>
      {dialog}
    </>
  );
}
