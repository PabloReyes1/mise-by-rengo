// Captura de contingencia (Docs/09 §10.2): pasar al sistema una comanda del talonario de papel.
// Entra con su número y la hora real; el pedido no va a cocina (ya se sirvió) y el cobro va al turno
// abierto de esta caja. Al terminar, el formulario queda listo para el siguiente número.
import { fromCents, lineTotal, toCents } from '@mise/shared/domain/billing';
import { newId } from '@mise/shared/domain/ids';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { useRegional } from '../../../core/config/index.js';
import { formatMoney, toMoney } from '../../../core/format/index.js';
import { Button, Modal, Select, TextInput } from '../../../core/ui/index.js';
import { usePaymentMethods } from '../api/qr-precheck-api.js';
import {
  newCaptureIds,
  placeLabel,
  useCapturePaper,
  useDeviceUsers,
  useMenuForCapture,
  type CaptureIds,
  type PaperLine,
} from '../api/paper-api.js';

/** "2026-11-30T21:15" en la hora local del navegador, para el campo de fecha y hora. */
function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const NO_PAYMENT = 'none';

export function PaperCaptureDialog({
  open,
  onClose,
  cashRegisterId,
}: {
  open: boolean;
  onClose: () => void;
  cashRegisterId: string;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Capturar comanda de papel"
      description="Copia la comanda del talonario tal como está escrita. No se envía a cocina."
      className="max-w-xl"
    >
      {open && <CaptureForm cashRegisterId={cashRegisterId} onClose={onClose} />}
    </Modal>
  );
}

function CaptureForm({ cashRegisterId, onClose }: { cashRegisterId: string; onClose: () => void }) {
  const regional = useRegional();
  const menu = useMenuForCapture();
  const users = useDeviceUsers();
  const methods = usePaymentMethods();
  const capture = useCapturePaper(cashRegisterId);

  const [ids, setIds] = useState<CaptureIds>(newCaptureIds);
  const [number, setNumber] = useState('');
  const [at, setAt] = useState(() => localInput(new Date()));
  const [orderTypeCode, setOrderType] = useState<'MESA' | 'PARA_LLEVAR'>('MESA');
  const [place, setPlace] = useState('');
  const [waiterId, setWaiterId] = useState('');
  const [guests, setGuests] = useState('1');
  const [lines, setLines] = useState<PaperLine[]>([]);
  const [search, setSearch] = useState('');
  const [methodId, setMethodId] = useState('');
  const [reference, setReference] = useState('');
  const [done, setDone] = useState<string | null>(null);

  const methodList = methods.data ?? [];
  const chosenMethod =
    methodId === NO_PAYMENT
      ? null
      : (methodList.find((m) => m.id === methodId) ?? methodList[0] ?? null);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return (menu.data?.products ?? [])
      .filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase() === q)
      .slice(0, 6);
  }, [search, menu.data]);

  const total = fromCents(
    lines.reduce((t, l) => {
      const price = toMoney(l.unitPrice);
      return t + (price ? toCents(lineTotal(price, [], l.quantity)) : 0);
    }, 0),
  );

  const paperNumber = /^\d{1,6}$/.test(number.trim()) ? Number(number.trim()) : null;
  const atDate = at ? new Date(at) : null;
  const guestsN = /^\d{1,3}$/.test(guests) ? Number(guests) : null;
  const problem =
    paperNumber === null || paperNumber < 1
      ? 'Escribe el Nº del talonario'
      : !atDate || Number.isNaN(atDate.getTime())
        ? 'Escribe la fecha y hora del papel'
        : atDate.getTime() > Date.now() + 60_000
          ? 'La hora del papel no puede ser futura'
          : !guestsN || guestsN < 1
            ? 'Escribe cuántos comensales'
            : lines.length === 0
              ? 'Agrega lo que dice la comanda'
              : lines.some((l) => !toMoney(l.unitPrice))
                ? 'Revisa los precios'
                : chosenMethod?.requiresReference && !reference.trim()
                  ? `${chosenMethod.name} pide referencia`
                  : null;

  const add = (p: { id: string; name: string; price: string }) => {
    setLines((ls) => [
      ...ls,
      { key: newId(), productId: p.id, name: p.name, quantity: 1, unitPrice: p.price, note: '' },
    ]);
    setSearch('');
  };
  const patch = (key: string, change: Partial<PaperLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));

  const submit = () => {
    if (problem || paperNumber === null || !atDate || !guestsN) return;
    capture.mutate(
      {
        ids,
        capture: {
          number: paperNumber,
          at: atDate.toISOString(),
          orderTypeCode,
          place,
          waiterId: waiterId || null,
          guests: guestsN,
          lines: lines.map((l) => ({ ...l, unitPrice: toMoney(l.unitPrice)! })),
          payment: chosenMethod ? { methodId: chosenMethod.id, reference } : null,
          total,
        },
      },
      {
        onSuccess: ({ folio }) => {
          const label = placeLabel({ number: paperNumber, orderTypeCode, place });
          setDone(
            folio
              ? `${label}: capturada y cobrada, recibo ${folio}.`
              : `${label}: capturada. Quedó abierta en «Por cobrar».`,
          );
          // Listo para el siguiente papel del talonario
          setIds(newCaptureIds());
          setNumber(String(paperNumber + 1));
          setPlace('');
          setGuests('1');
          setLines([]);
          setReference('');
        },
      },
    );
  };

  const error =
    capture.error instanceof ApiError
      ? capture.error.message
      : capture.error
        ? 'No se pudo capturar. Revisa la conexión y vuelve a intentar.'
        : null;

  return (
    <div className="flex flex-col gap-4">
      {done && (
        <p
          role="status"
          className="rounded-md border-2 border-success bg-background px-4 py-3 text-base"
        >
          {done}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput
          label="Nº del talonario"
          inputMode="numeric"
          value={number}
          maxLength={6}
          onChange={(e) => {
            setNumber(e.target.value);
            setDone(null);
          }}
        />
        <TextInput
          label="Fecha y hora del papel"
          type="datetime-local"
          value={at}
          max={localInput(new Date())}
          onChange={(e) => setAt(e.target.value)}
        />
        <Select
          label="Tipo"
          value={orderTypeCode}
          options={[
            { value: 'MESA', label: 'Mesa' },
            { value: 'PARA_LLEVAR', label: 'Para llevar' },
          ]}
          onChange={(e) => setOrderType(e.target.value as 'MESA' | 'PARA_LLEVAR')}
        />
        <TextInput
          label={orderTypeCode === 'MESA' ? 'Mesa (como dice el papel)' : 'Cliente (opcional)'}
          value={place}
          maxLength={40}
          onChange={(e) => setPlace(e.target.value)}
        />
        <Select
          label="Mesero"
          value={waiterId}
          options={[
            { value: '', label: 'Yo (quien captura)' },
            ...(users.data ?? []).map((u) => ({ value: u.id, label: u.fullName })),
          ]}
          onChange={(e) => setWaiterId(e.target.value)}
        />
        <TextInput
          label="Comensales"
          inputMode="numeric"
          value={guests}
          maxLength={3}
          onChange={(e) => setGuests(e.target.value)}
        />
      </div>

      <section className="flex flex-col gap-2">
        <TextInput
          label="Agregar producto"
          hint="Escribe parte del nombre. Los modificadores van en la nota."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {matches.length > 0 && (
          <ul className="flex flex-col divide-y divide-accent rounded-md border border-accent">
            {matches.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="flex w-full justify-between gap-3 px-3 py-2 text-left text-base hover:bg-accent/40"
                  onClick={() => add(p)}
                >
                  <span>{p.name}</span>
                  <span className="tabular text-secondary">{formatMoney(p.price, regional)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {lines.length > 0 && (
          <ul className="flex flex-col divide-y divide-accent border-y border-accent">
            {lines.map((l) => (
              <li key={l.key} className="flex flex-col gap-2 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{l.name}</span>
                  <Button
                    variant="outline"
                    icon={<Trash2 />}
                    aria-label={`Quitar ${l.name}`}
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  />
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex items-center gap-1" aria-label={`Cantidad de ${l.name}`}>
                    <Button
                      variant="outline"
                      icon={<Minus />}
                      aria-label="Uno menos"
                      disabled={l.quantity <= 1}
                      onClick={() => patch(l.key, { quantity: l.quantity - 1 })}
                    />
                    <span className="w-8 text-center font-semibold tabular">{l.quantity}</span>
                    <Button
                      variant="outline"
                      icon={<Plus />}
                      aria-label="Uno más"
                      disabled={l.quantity >= 99}
                      onClick={() => patch(l.key, { quantity: l.quantity + 1 })}
                    />
                  </div>
                  <TextInput
                    label="Precio c/u"
                    inputMode="decimal"
                    className="w-28"
                    value={l.unitPrice}
                    error={toMoney(l.unitPrice) ? undefined : 'Monto'}
                    onChange={(e) => patch(l.key, { unitPrice: e.target.value })}
                  />
                  <TextInput
                    label="Nota"
                    className="min-w-40 flex-1"
                    value={l.note}
                    maxLength={140}
                    onChange={(e) => patch(l.key, { note: e.target.value })}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="flex justify-between text-lg font-bold">
          <span>Total</span>
          <span className="tabular">{formatMoney(total, regional)}</span>
        </p>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Pago anotado en el papel"
          value={chosenMethod?.id ?? NO_PAYMENT}
          options={[
            ...methodList.map((m) => ({ value: m.id, label: m.name })),
            { value: NO_PAYMENT, label: 'No se cobró (cobrar en caja)' },
          ]}
          onChange={(e) => setMethodId(e.target.value)}
        />
        {chosenMethod?.requiresReference && (
          <TextInput
            label="Referencia"
            value={reference}
            maxLength={60}
            onChange={(e) => setReference(e.target.value)}
          />
        )}
      </div>
      {chosenMethod?.kind === 'CASH' && (
        <p className="text-sm text-secondary">El efectivo se suma al turno abierto de esta caja.</p>
      )}

      {(error ?? (lines.length > 0 || number ? problem : null)) && (
        <p
          role="alert"
          className={
            error
              ? 'rounded-md border-2 border-error bg-background px-4 py-3 text-base'
              : 'text-base text-error'
          }
        >
          {error ?? problem}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>
          Terminar
        </Button>
        <Button loading={capture.isPending} disabled={!!problem} onClick={submit}>
          {chosenMethod ? `Capturar y cobrar ${formatMoney(total, regional)}` : 'Capturar'}
        </Button>
      </div>
    </div>
  );
}
