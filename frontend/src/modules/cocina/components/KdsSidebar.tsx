// Columna lateral del KDS (Docs/18 §6c): "Todo el día" (unidades pendientes por producto entre
// todos los pedidos) y los pedidos listos, del más reciente al más antiguo, con "Regresar".
import { CircleCheck, ListOrdered, QrCode, Undo2 } from 'lucide-react';
import { Button, elapsedLabel } from '../../../core/ui/index.js';
import type { AllDayLine } from '../hooks/kds-all-day.js';
import type { KdsView } from '../hooks/kds-offline.js';
import { minutesSince } from '../hooks/kds-timing.js';
import { kdsFolio, kdsWhere } from './KdsCard.js';

const plural = (n: number) => `${n} ${n === 1 ? 'ítem' : 'ítems'}`;

export function AllDayPanel({ lines }: { lines: AllDayLine[] }) {
  const total = lines.reduce((s, l) => s + l.quantity, 0);
  return (
    <section
      aria-labelledby="kds-all-day"
      className="flex flex-col overflow-hidden rounded-md border-2 border-primary bg-background"
    >
      <h3
        id="kds-all-day"
        className="flex items-center justify-between gap-2 bg-primary px-3 py-2 text-lg font-bold text-white"
      >
        <span className="flex items-center gap-2">
          <ListOrdered aria-hidden className="size-5" />
          Todo el día
        </span>
        <span className="tabular">{total} u.</span>
      </h3>
      {lines.length === 0 ? (
        <p className="px-3 py-4 text-base">Nada pendiente por cocinar.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-surface">
          {lines.map((l) => (
            <li key={l.name} className="flex items-baseline gap-3 px-3 py-2">
              <span className="w-10 shrink-0 text-right text-xl font-bold tabular">
                {l.quantity}
              </span>
              <span className="min-w-0 flex-1 text-base leading-snug font-semibold">{l.name}</span>
              {l.orders > 1 && (
                <span className="shrink-0 text-sm text-secondary tabular">{l.orders} pedidos</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ReadyPanel({
  orders,
  now,
  busyId,
  onRecall,
}: {
  orders: KdsView[];
  now: number;
  busyId: string | null;
  onRecall: (order: KdsView) => void;
}) {
  return (
    <section aria-labelledby="kds-ready" className="flex flex-col gap-2">
      <h3 id="kds-ready" className="flex items-center gap-2 text-lg font-bold">
        <CircleCheck aria-hidden className="size-5 text-success" />
        Listos para entregar <span className="tabular text-secondary">({orders.length})</span>
      </h3>
      {orders.length === 0 ? (
        <p className="rounded-md bg-surface px-3 py-3 text-base">Ningún pedido listo por ahora.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {orders.map((o) => {
            const where = kdsWhere(o);
            const since = o.readyAt ? minutesSince(o.readyAt, now) : null;
            return (
              <li
                key={o.id}
                className="flex flex-col gap-2 rounded-md border border-accent bg-background p-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-lg leading-tight font-bold">{where.title}</span>
                    {where.detail && <span className="text-sm font-semibold">{where.detail}</span>}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular">#{kdsFolio(o)}</span>
                </div>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {since === null
                      ? 'Listo'
                      : since < 1
                        ? 'Listo recién'
                        : `Listo hace ${elapsedLabel(since)}`}
                    {' · '}
                    {plural(o.items.filter((i) => i.status !== 'CANCELADO').length)}
                  </span>
                  {o.viaQr && (
                    <span className="inline-flex items-center gap-1 rounded-sm bg-warning px-1.5 text-xs font-bold text-primary">
                      <QrCode aria-hidden className="size-3.5" />
                      POR QR
                    </span>
                  )}
                </p>
                <Button
                  variant="outline"
                  fullWidth
                  icon={<Undo2 />}
                  loading={busyId === o.id}
                  aria-label={`Regresar a preparación: ${where.title}, orden ${kdsFolio(o)}`}
                  onClick={() => onRecall(o)}
                >
                  Regresar a preparación
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
