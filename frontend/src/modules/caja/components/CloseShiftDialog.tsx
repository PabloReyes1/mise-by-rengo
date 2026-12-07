// Corte de caja (Docs/05 paso 13, H3 #20): se cuenta el efectivo (a ciegas si no tiene
// cash.view_expected), por denominación o el total, se cierra y se imprime el corte.
// Rediseño 2026-12-06 (Docs/18 §6c): billetes y monedas aparte, resumen fijo abajo y diferencia
// con signo, ícono y texto ("Faltan Q 25.00").
// Reasignado a Deniscito (doc 17 §3.1).
import type { CashRegister, ShiftReport } from '@mise/shared/contracts/cash';
import { fromCents, toCents } from '@mise/shared/domain/billing';
import { CircleAlert, CircleCheck, CircleMinus, CirclePlus, WifiOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { usePublicConfig, useRegional, useTicketPrinter } from '../../../core/config/index.js';
import { formatDateTime, formatMoney, toMoney } from '../../../core/format/index.js';
import { corteDocument, type PrintDocument } from '../../../core/print/index.js';
import { Button, Modal, NumberInput, TextInput } from '../../../core/ui/index.js';
import { OutboxRejectedError } from '../../../core/offline/index.js';
import { useSession } from '../../../core/session/index.js';
import { useCloseShift } from '../api/cash-api.js';
import { localFinalReport } from '../hooks/provisional-close.js';
import { cashDifference, type CashDifference } from '../hooks/caja-view.js';

/** Billetes y monedas de quetzal (SC-59: se podrán configurar por caja, PA-025). */
const BILLS = ['200.00', '100.00', '50.00', '20.00', '10.00', '5.00'] as const;
const COINS = ['1.00', '0.50', '0.25', '0.10', '0.05'] as const;
const DENOMINATIONS: readonly string[] = [...BILLS, ...COINS];

export function printCorte(
  report: ShiftReport,
  restaurant: string,
  regional: ReturnType<typeof useRegional>,
  print: (doc: PrintDocument) => Promise<void>,
  reprint = false,
) {
  const m = (v: string) => formatMoney(v, regional);
  void print(
    corteDocument({
      restaurant,
      register: report.cashRegisterName,
      openedBy: report.openedByName,
      openedAt: formatDateTime(report.openedAt, regional),
      closedBy: report.closedByName ?? '',
      closedAt: report.closedAt ? formatDateTime(report.closedAt, regional) : '',
      salesByMethod: report.salesByMethod.map((s) => ({ ...s, amount: m(s.amount) })),
      totalCollected: m(report.totalCollected),
      tips: m(report.tipsTotal),
      openingFloat: m(report.openingFloat),
      cashSales: m(report.cashSales),
      deposits: { count: report.deposits.count, amount: m(report.deposits.amount) },
      withdrawals: { count: report.withdrawals.count, amount: m(report.withdrawals.amount) },
      reversals: { count: report.reversals.count, amount: m(report.reversals.amount) },
      expected: m(report.expectedCash ?? '0.00'),
      counted: m(report.countedCash ?? '0.00'),
      difference: report.difference?.startsWith('-')
        ? `-${m(report.difference.slice(1))}`
        : m(report.difference ?? '0.00'),
      comment: report.comment,
      counts: report.counts.map((c) => ({
        ...c,
        denomination: m(c.denomination),
        amount: m(fromCents(toCents(c.denomination) * c.quantity)),
      })),
      billsPaid: report.billsPaid,
      provisional: report.status === 'CERRADO_PROVISIONAL',
      discounts: m(report.discountsTotal),
      netSales: m(report.netSales),
      reprint,
    }),
  );
}

export function CloseShiftDialog({
  register,
  start,
  onClose,
}: {
  register: CashRegister;
  /**
   * Reporte al empezar el corte (expectedCash null si es a ciegas). Con closedOffline, es el corte
   * provisional sin conexión y provisionalExpectedCash trae el esperado del dispositivo
   */
  start: ShiftReport | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={start !== null}
      onClose={onClose}
      className="w-[min(44rem,calc(100vw-2rem))]!"
      description={
        start && start.expectedCash === null
          ? 'Cuenta el efectivo del cajón. El total se suma solo.'
          : 'Cuenta el efectivo del cajón. El total y la diferencia se calculan solos.'
      }
      title={
        start?.closedOffline ? `Corte provisional · ${register.name}` : `Corte · ${register.name}`
      }
    >
      {start && <CloseForm start={start} onDone={onClose} />}
    </Modal>
  );
}

function CloseForm({ start, onDone }: { start: ShiftReport; onDone: () => void }) {
  const session = useSession();
  const provisional = start.closedOffline ? start.provisionalExpectedCash : null;
  const regional = useRegional();
  const printCorteDoc = useTicketPrinter('CORTE');
  const config = usePublicConfig();
  const close = useCloseShift();
  const [byDenomination, setByDenomination] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState('');
  const [comment, setComment] = useState('');
  const countedFromBills = fromCents(
    DENOMINATIONS.reduce((t, d) => t + toCents(d) * (counts[d] ?? 0), 0),
  );
  const counted = byDenomination ? countedFromBills : toMoney(total);
  // Sin conexión el servidor no puede pedir el comentario: se pide aquí si hay diferencia
  const missingComment =
    provisional !== null && counted !== null && counted !== provisional && !comment.trim();
  const error =
    close.error instanceof ApiError || close.error instanceof OutboxRejectedError
      ? close.error.message
      : close.error
        ? 'No se pudo cerrar'
        : null;
  // El esperado solo se ve con cash.view_expected (si no, el corte es a ciegas)
  const expected = start.expectedCash;
  const difference = expected !== null && counted ? cashDifference(counted, expected) : null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!counted || missingComment) return;
        const closedAt = new Date().toISOString();
        const countList = byDenomination
          ? DENOMINATIONS.filter((d) => (counts[d] ?? 0) > 0).map((d) => ({
              denomination: d,
              quantity: counts[d]!,
            }))
          : [];
        close.mutate(
          {
            shiftId: start.shiftId,
            countedCash: counted,
            ...(byDenomination
              ? {
                  counts: DENOMINATIONS.filter((d) => (counts[d] ?? 0) > 0).map((d) => ({
                    denomination: d,
                    quantity: counts[d]!,
                  })),
                }
              : {}),
            ...(comment.trim() ? { comment: comment.trim() } : {}),
            ...(provisional ? { provisional: { expectedCash: provisional, closedAt } } : {}),
          },
          {
            onSuccess: (outcome) => {
              // Sin conexión se imprime el corte provisional con lo que sabe el dispositivo
              const report =
                outcome.status === 'applied'
                  ? outcome.data
                  : localFinalReport(start, {
                      expected: provisional ?? start.expectedCash ?? '0.00',
                      counted,
                      counts: countList,
                      comment: comment.trim() || null,
                      closedAt,
                      closedByName: session?.user.fullName ?? '',
                    });
              printCorte(report, config.data?.tradeName ?? '', regional, printCorteDoc);
              onDone();
            },
          },
        );
      }}
    >
      {provisional !== null && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-md bg-warning px-4 py-3 text-base text-primary"
        >
          <WifiOff aria-hidden className="mt-0.5 size-5 shrink-0" />
          <span>
            Sin conexión: el corte queda provisional. El esperado sale de lo que conoce esta caja;
            al volver la conexión se cierra con todas las operaciones y, si cambia, el gerente lo
            revisa. Abrir otro turno pide conexión.
          </span>
        </p>
      )}
      <div role="radiogroup" aria-label="Cómo contar" className="grid grid-cols-2 gap-2">
        {[
          [true, 'Por billete y moneda'],
          [false, 'Solo el total'],
        ].map(([v, label]) => (
          <Button
            key={String(v)}
            role="radio"
            aria-checked={byDenomination === v}
            variant={byDenomination === v ? 'primary' : 'outline'}
            onClick={() => setByDenomination(v as boolean)}
          >
            {label as string}
          </Button>
        ))}
      </div>
      {byDenomination ? (
        <div className="flex flex-col gap-4">
          {(
            [
              ['Billetes', BILLS],
              ['Monedas', COINS],
            ] as const
          ).map(([group, list]) => (
            <fieldset key={group} className="flex flex-col gap-2">
              <legend className="mb-2 text-base font-bold">{group}</legend>
              <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3">
                {list.map((d) => {
                  const qty = counts[d] ?? 0;
                  return (
                    <NumberInput
                      key={d}
                      label={formatMoney(d, regional)}
                      min={0}
                      max={100000}
                      value={qty}
                      hint={
                        qty > 0
                          ? `= ${formatMoney(fromCents(toCents(d) * qty), regional)}`
                          : undefined
                      }
                      onChange={(n) => setCounts({ ...counts, [d]: n })}
                    />
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      ) : (
        <TextInput
          label="Efectivo contado"
          inputMode="decimal"
          value={total}
          error={total && !toMoney(total) ? 'Escribe un monto, ej. 1250 o 1250.50' : undefined}
          onChange={(e) => setTotal(e.target.value)}
        />
      )}
      <TextInput
        label="Comentario"
        hint="Obligatorio si hay diferencia"
        error={missingComment ? 'Hay diferencia: escribe un comentario' : undefined}
        value={comment}
        maxLength={500}
        onChange={(e) => setComment(e.target.value)}
      />
      {/* Resumen fijo abajo: contado, esperado y diferencia siempre a la vista al contar */}
      <div className="sticky bottom-0 -mx-6 -mb-6 flex flex-col gap-3 border-t border-accent bg-background px-6 pt-4 pb-6">
        <dl className="flex flex-col gap-1 text-base">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="font-semibold">Contado</dt>
            <dd className="text-2xl font-bold tabular" aria-live="polite">
              {formatMoney(counted ?? '0.00', regional)}
            </dd>
          </div>
          {expected !== null ? (
            <div className="flex items-baseline justify-between gap-3">
              <dt>{provisional !== null ? 'Esperado (provisional)' : 'Esperado'}</dt>
              <dd className="tabular">{formatMoney(expected, regional)}</dd>
            </div>
          ) : (
            <p className="text-sm text-secondary">
              Corte a ciegas: el esperado y la diferencia se ven al cerrar.
            </p>
          )}
        </dl>
        {difference && <DifferenceBox difference={difference} />}
        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border-2 border-error bg-background px-4 py-3 text-base"
          >
            <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
            <span>{error}</span>
          </p>
        )}
        <Button type="submit" size="lg" fullWidth disabled={!counted} loading={close.isPending}>
          Cerrar turno e imprimir corte
        </Button>
      </div>
    </form>
  );
}

const DIFFERENCE_STYLE: Record<
  CashDifference['kind'],
  { box: string; icon: ReactNode; title: string }
> = {
  cuadra: {
    box: 'border-2 border-success',
    icon: <CircleCheck aria-hidden className="size-6 shrink-0 text-success" />,
    title: 'Cuadra',
  },
  faltan: {
    box: 'border-2 border-error',
    icon: <CircleMinus aria-hidden className="size-6 shrink-0 text-error" />,
    title: 'Faltan',
  },
  sobran: {
    box: 'border-2 border-secondary',
    icon: <CirclePlus aria-hidden className="size-6 shrink-0 text-secondary" />,
    title: 'Sobran',
  },
};

/** Diferencia con signo, ícono y texto: "Faltan Q 25.00" (nunca solo color, Docs/18 §6c). */
function DifferenceBox({ difference }: { difference: CashDifference }) {
  const regional = useRegional();
  const style = DIFFERENCE_STYLE[difference.kind];
  const amount = formatMoney(difference.amount, regional);
  const signed =
    difference.kind === 'faltan'
      ? `−${amount}`
      : difference.kind === 'sobran'
        ? `+${amount}`
        : amount;
  return (
    <p
      role="status"
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-background px-4 py-3 ${style.box}`}
    >
      <span className="flex items-center gap-2 text-lg font-bold whitespace-nowrap">
        {style.icon}
        {difference.kind === 'cuadra' ? 'Cuadra' : `${style.title} ${amount}`}
      </span>
      <span className="text-base whitespace-nowrap tabular" aria-label={`Diferencia ${signed}`}>
        Diferencia {signed}
      </span>
    </p>
  );
}
