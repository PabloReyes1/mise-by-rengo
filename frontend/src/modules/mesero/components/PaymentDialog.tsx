// Cobrar una cuenta (Docs/05 paso 11, H3 #19). Reasignado a Deniscito (doc 17 §3.1).
// Lo usan el mesero y la caja. Propina sugerida y editable (S-10) en chips 0/10/15 %/Otro, pagos
// mixtos, efectivo rápido ("Exacto" y los siguientes billetes) con el vuelto en grande
// (Docs/18 §6c, reemplaza la regla "sin botones de billetes" del 2026-11-23), referencia
// opcional en tarjeta, NIT o CF. Lo cobrado tiene que sumar exactamente el total.
import type { Bill, PaymentMethod } from '@mise/shared/contracts/billing';
import { sumMoney, toCents, fromCents } from '@mise/shared/domain/billing';
import { newId } from '@mise/shared/domain/ids';
import { Banknote, CircleAlert, CircleCheck, Plus, Trash2, Wallet } from 'lucide-react';
import { useState } from 'react';
import { usePublicConfig, useRegional } from '../../../core/config/index.js';
import { formatMoney, toMoney } from '../../../core/format/index.js';
import { Button, cx, Modal, TextInput } from '../../../core/ui/index.js';
import { usePaymentMethods } from '../api/bill-api.js';
import { quickCashAmounts, suggestedTipPct, tipForPct, tipPercentOptions } from './pos-helpers.js';

export interface PaymentRow {
  id: string;
  methodId: string;
  amount: string;
  tendered: string;
  reference: string;
}

export interface PaymentResult {
  tipAmount: string;
  payments: {
    id: string;
    methodId: string;
    amount: string;
    tendered?: string;
    reference?: string;
  }[];
  customerNit: string;
  customerTaxName: string;
}

export function PaymentDialog({
  bill,
  isTakeaway,
  loading,
  error,
  onClose,
  onPay,
}: {
  bill: Bill | null;
  isTakeaway: boolean;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onPay: (result: PaymentResult) => void;
}) {
  return (
    <Modal open={bill !== null} onClose={onClose} title={bill ? `Cobrar ${bill.name}` : 'Cobrar'}>
      {bill && (
        <PaymentForm
          key={bill.id}
          bill={bill}
          isTakeaway={isTakeaway}
          loading={loading}
          error={error}
          onPay={onPay}
        />
      )}
    </Modal>
  );
}

function PaymentForm({
  bill,
  isTakeaway,
  loading,
  error,
  onPay,
}: {
  bill: Bill;
  isTakeaway: boolean;
  loading: boolean;
  error: string | null;
  onPay: (result: PaymentResult) => void;
}) {
  const regional = useRegional();
  const config = usePublicConfig();
  const methods = usePaymentMethods();
  const tips = config.data?.tips;
  const tipApplies = Boolean(tips?.enabled && (!isTakeaway || tips.appliesTakeaway));
  // Propina sugerida preseleccionada (10 % si el restaurante no fijó otra, Docs/18 §6c)
  const suggestedPct = suggestedTipPct(tips);
  const [tipChoice, setTipChoice] = useState<number | 'other'>(suggestedPct);
  const [customTip, setCustomTip] = useState('');
  const tipValue = !tipApplies
    ? '0.00'
    : tipChoice === 'other'
      ? (toMoney(customTip) ?? '0.00')
      : tipForPct(bill.total, tipChoice);
  const due = sumMoney([bill.total, tipValue]);
  const cash = methods.data?.find((m) => m.kind === 'CASH');
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const base: PaymentRow[] =
    rows.length || !methods.data?.length
      ? rows
      : [
          {
            id: newId(),
            methodId: (cash ?? methods.data[0]!).id,
            amount: due,
            tendered: '',
            reference: '',
          },
        ];
  // Con un solo pago, el monto es siempre el total (también si cambia la propina)
  const list: PaymentRow[] = base.length === 1 ? [{ ...base[0]!, amount: due }] : base;
  const [nit, setNit] = useState('CF');
  const [taxName, setTaxName] = useState('');

  const methodOf = (id: string): PaymentMethod | undefined =>
    methods.data?.find((m) => m.id === id);
  const update = (i: number, patch: Partial<PaymentRow>) =>
    setRows(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const applied = sumMoney(list.map((r) => toMoney(r.amount) ?? '0.00'));
  const remaining = toCents(due) - toCents(applied);
  const changeOf = (r: PaymentRow) => {
    const t = toMoney(r.tendered);
    const a = toMoney(r.amount);
    return t && a && toCents(t) >= toCents(a) ? fromCents(toCents(t) - toCents(a)) : null;
  };
  /** Tarjeta, transferencia…: no dan cambio, así que no pueden pasar de lo que falta (PR-011). */
  const overpaidBy = (i: number): string | null => {
    const r = list[i]!;
    const m = methodOf(r.methodId);
    const a = toMoney(r.amount);
    if (!m || m.givesChange || !a) return null;
    const others = list.reduce(
      (s, o, j) => (j === i ? s : s + toCents(toMoney(o.amount) ?? '0.00')),
      0,
    );
    const max = Math.max(0, toCents(due) - others);
    return toCents(a) > max
      ? `${m.name} no da cambio: máximo ${formatMoney(fromCents(max), regional)}`
      : null;
  };
  const problems = list.flatMap((r, i) => {
    const m = methodOf(r.methodId);
    if (!toMoney(r.amount) || toCents(toMoney(r.amount)!) <= 0) return ['Revisa los montos'];
    const over = overpaidBy(i);
    if (over) return [over];
    if (m?.requiresReference && !r.reference.trim()) return [`${m.name} pide referencia`];
    if (m?.givesChange && r.tendered && !changeOf(r)) return ['El efectivo recibido no alcanza'];
    return [];
  });
  const ready = remaining === 0 && problems.length === 0 && list.length > 0;
  const mixed = list.length > 1;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onPay({
          tipAmount: tipValue,
          customerNit: nit.trim() || 'CF',
          customerTaxName: taxName.trim(),
          payments: list.map((r) => {
            const m = methodOf(r.methodId);
            return {
              id: r.id,
              methodId: r.methodId,
              amount: toMoney(r.amount)!,
              ...(m?.givesChange && toMoney(r.tendered) ? { tendered: toMoney(r.tendered)! } : {}),
              ...(r.reference.trim() ? { reference: r.reference.trim() } : {}),
            };
          }),
        });
      }}
    >
      {/* Resumen: consumo, propina y total, cifras a la derecha */}
      <div className="flex flex-col gap-3 rounded-md bg-surface p-4 text-base">
        <div className="flex justify-between gap-3">
          <span>Consumo</span>
          <span className="tabular">{formatMoney(bill.total, regional)}</span>
        </div>
        {tipApplies && (
          <div className="flex flex-col gap-2">
            <div className="flex justify-between gap-3">
              <span>
                Propina <span className="text-sm">(voluntaria)</span>
              </span>
              <span className="tabular">{formatMoney(tipValue, regional)}</span>
            </div>
            {tips?.editable ? (
              <>
                <div role="radiogroup" aria-label="Propina" className="grid grid-cols-4 gap-2">
                  {[...tipPercentOptions(suggestedPct), 'other' as const].map((opt) => {
                    const on = tipChoice === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setTipChoice(opt)}
                        className={cx(
                          'min-h-12 rounded-md border px-2 text-base font-semibold tabular',
                          on
                            ? 'border-primary bg-primary text-white'
                            : 'border-secondary bg-background text-secondary hover:bg-surface',
                        )}
                      >
                        {opt === 'other' ? 'Otro' : `${opt} %`}
                      </button>
                    );
                  })}
                </div>
                {tipChoice === 'other' && (
                  <TextInput
                    label="Propina (monto)"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={customTip}
                    error={
                      customTip.trim() && !toMoney(customTip)
                        ? 'Escribe un monto, ej. 20.00'
                        : undefined
                    }
                    onChange={(e) => setCustomTip(e.target.value)}
                  />
                )}
              </>
            ) : (
              <p className="text-sm">Propina fija del {suggestedPct} %.</p>
            )}
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3 border-t border-accent pt-3">
          <span className="text-lg font-bold">Total a pagar</span>
          <span className="text-2xl font-bold tabular">{formatMoney(due, regional)}</span>
        </div>
      </div>

      {list.map((r, i) => {
        const m = methodOf(r.methodId);
        const change = changeOf(r);
        const amount = toMoney(r.amount);
        const exact = Boolean(amount && toMoney(r.tendered) === amount);
        return (
          <fieldset key={r.id} className="flex flex-col gap-3">
            <legend className="mb-2 text-base font-bold">
              {mixed ? `Pago ${i + 1}` : 'Forma de pago'}
            </legend>
            <div
              role="radiogroup"
              aria-label="Método de pago"
              className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3"
            >
              {methods.data?.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={opt.id === r.methodId}
                  onClick={() => update(i, { methodId: opt.id, tendered: '', reference: '' })}
                  className={cx(
                    'min-h-12 rounded-md border px-3 text-base font-semibold',
                    opt.id === r.methodId
                      ? 'border-primary bg-primary text-white'
                      : 'border-secondary bg-background text-secondary hover:bg-surface',
                  )}
                >
                  {opt.name}
                </button>
              ))}
            </div>
            {mixed && (
              <TextInput
                label="Monto de este pago"
                inputMode="decimal"
                value={r.amount}
                error={overpaidBy(i) ?? undefined}
                onChange={(e) => update(i, { amount: e.target.value })}
              />
            )}
            {m?.givesChange && amount && (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-semibold">Recibido</span>
                <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
                  {[amount, ...quickCashAmounts(amount)].map((value, k) => {
                    const on = toMoney(r.tendered) === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => update(i, { tendered: value })}
                        className={cx(
                          'flex min-h-14 flex-col items-center justify-center rounded-md border px-2 text-base font-bold tabular',
                          on
                            ? 'border-primary bg-primary text-white'
                            : 'border-secondary bg-background text-primary hover:bg-surface',
                        )}
                      >
                        {k === 0 ? (
                          <>
                            <span>Exacto</span>
                            <span className="text-xs font-semibold">
                              {formatMoney(value, regional)}
                            </span>
                          </>
                        ) : (
                          formatMoney(value, regional)
                        )}
                      </button>
                    );
                  })}
                </div>
                <TextInput
                  label="Otro monto recibido"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={r.tendered}
                  onChange={(e) => update(i, { tendered: e.target.value })}
                />
                {change && (
                  <p
                    aria-live="polite"
                    className="flex items-center justify-between gap-3 rounded-md border-2 border-primary px-4 py-3"
                  >
                    <span className="flex items-center gap-2 text-lg font-bold">
                      <Banknote aria-hidden className="size-6 text-secondary" />
                      {exact ? 'Sin vuelto' : 'Vuelto'}
                    </span>
                    <span className="text-2xl font-bold tabular">
                      {formatMoney(change, regional)}
                    </span>
                  </p>
                )}
              </div>
            )}
            {m && !m.givesChange && (
              <TextInput
                label={m.requiresReference ? 'Referencia' : 'Referencia (opcional)'}
                hint={m.kind === 'CARD' ? 'Últimos 4 dígitos o número del voucher' : undefined}
                value={r.reference}
                maxLength={60}
                autoComplete="off"
                inputMode={m.kind === 'CARD' ? 'numeric' : undefined}
                onChange={(e) => update(i, { reference: e.target.value })}
              />
            )}
            {mixed && (
              <Button
                variant="outline"
                icon={<Trash2 />}
                onClick={() => setRows(list.filter((_, j) => j !== i))}
              >
                Quitar este pago
              </Button>
            )}
          </fieldset>
        );
      })}

      <Button
        variant="outline"
        icon={<Plus />}
        disabled={list.length === 0 || (mixed && remaining <= 0)}
        onClick={() =>
          setRows([
            ...list,
            {
              id: newId(),
              methodId: methods.data?.find((m) => m.kind !== 'CASH')?.id ?? list[0]!.methodId,
              // Con un solo pago, el segundo empieza vacío y el primero se ajusta a mano
              amount: mixed ? fromCents(Math.max(0, remaining)) : '',
              tendered: '',
              reference: '',
            },
          ])
        }
      >
        Dividir en otro pago (mixto)
      </Button>

      {mixed && (
        <p className="flex items-center gap-2 text-base font-semibold" aria-live="polite">
          {remaining === 0 ? (
            <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
          ) : (
            <CircleAlert aria-hidden className="size-5 shrink-0 text-error" />
          )}
          {remaining === 0
            ? 'Lo cobrado cubre el total.'
            : remaining > 0
              ? `Falta ${formatMoney(fromCents(remaining), regional)}`
              : `Sobra ${formatMoney(fromCents(-remaining), regional)}: revisa los montos`}
        </p>
      )}

      <details className="group rounded-md border border-accent">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 text-base font-semibold">
          <span>Datos del recibo</span>
          <span className="text-sm text-secondary">
            NIT {nit.trim() || 'CF'}
            {taxName.trim() ? ` · ${taxName.trim()}` : ''}
          </span>
        </summary>
        <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
          <TextInput
            label="NIT"
            hint='"CF" si es consumidor final'
            value={nit}
            maxLength={20}
            onChange={(e) => setNit(e.target.value)}
          />
          <TextInput
            label="Nombre (opcional)"
            value={taxName}
            maxLength={120}
            onChange={(e) => setTaxName(e.target.value)}
          />
        </div>
      </details>

      {(problems[0] ?? error) && (
        <p role="alert" className="flex items-start gap-2 text-base font-semibold">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
          <span>{problems[0] ?? error}</span>
        </p>
      )}
      {/* Siempre a la vista: cobrar el exacto en efectivo no obliga a desplazarse */}
      <div className="sticky -bottom-6 -mx-6 -mb-6 border-t border-accent bg-background px-6 pt-3 pb-6">
        <Button
          type="submit"
          size="lg"
          fullWidth
          icon={<Wallet />}
          disabled={!ready}
          loading={loading}
        >
          Cobrar {formatMoney(due, regional)}
        </Button>
      </div>
    </form>
  );
}
