// Tarjeta de un pedido en el KDS (Docs/05 pasos 5 a 7, Docs/18 §5.2 y §6c): franja con el estado de
// tiempo en texto e ícono ("Atrasado · 12 min"), mesa o "Para llevar" en grande, ítems ≥ 20 px con
// los modificadores con sangría y la nota con ícono. Tocar un ítem lo marca listo; el botón grande
// marca todo el pedido. Los cancelados se ven tachados con "CANCELADO". Nunca solo color.
import { Check, ChefHat, Circle, CircleCheck, MessageSquareText, QrCode, X } from 'lucide-react';
import { Button, cx, elapsedLabel } from '../../../core/ui/index.js';
import type { KdsView } from '../hooks/kds-offline.js';
import { minutesSince, urgency, URGENCY, type KdsTiming } from '../hooks/kds-timing.js';

export interface KdsCardProps {
  order: KdsView;
  now: number;
  timing: KdsTiming;
  busy: boolean;
  onAccept: () => void;
  onReady: () => void;
  onItemReady: (itemId: string) => void;
}

/** "Mesa 5" + "Salón", o "Para llevar" + el nombre del cliente. */
export function kdsWhere(order: KdsView): { title: string; detail: string | null } {
  if (order.table) {
    const [num, ...zone] = order.table.split(' · ');
    return { title: `Mesa ${num}`, detail: zone.join(' · ') || null };
  }
  if (order.orderTypeCode === 'MESA')
    return { title: order.customerName ?? 'Mesa sin asignar', detail: null };
  return { title: 'Para llevar', detail: order.customerName };
}

/** Folio definitivo con el temporal entre paréntesis (Docs/09 §5). */
export function kdsFolio(order: KdsView): string {
  return order.folio
    ? `${order.folio}${order.tempFolio ? ` (${order.tempFolio})` : ''}`
    : (order.tempFolio ?? 'SIN FOLIO');
}

export function KdsCard({
  order,
  now,
  timing,
  busy,
  onAccept,
  onReady,
  onItemReady,
}: KdsCardProps) {
  // El tiempo corre desde que se envió (kds_thresholds.from = SENT, Docs/07)
  const minutes = minutesSince(order.sentAt, now);
  const u = URGENCY[urgency(minutes, timing)];
  const where = kdsWhere(order);
  const folio = kdsFolio(order);
  const live = order.items.filter((i) => i.status !== 'CANCELADO');
  const fresh = order.status === 'ENVIADO';

  return (
    <article
      aria-label={`${where.title}${where.detail ? `, ${where.detail}` : ''}, orden ${folio}, ${u.label} ${elapsedLabel(minutes)}${order.viaQr ? ', recibido por QR' : ''}${order.syncedLate ? ', llegó tarde' : ''}`}
      className={cx(
        'flex flex-col overflow-hidden rounded-md border-2 bg-background',
        u.tone === 'error' ? 'border-error' : 'border-primary',
      )}
    >
      <div className={cx('flex flex-wrap items-center justify-between gap-x-3 px-3 py-2', u.bar)}>
        <span className="flex items-center gap-2 text-lg font-bold">
          <u.icon aria-hidden className="size-6 shrink-0" />
          {u.label}
        </span>
        <span className="text-xl font-bold tabular">{elapsedLabel(minutes)}</span>
      </div>

      <header className="flex flex-col gap-1 border-b-2 border-surface px-3 pt-2 pb-3">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 text-2xl leading-tight font-bold">{where.title}</h3>
          <span className="flex shrink-0 flex-col items-end gap-1 pt-1">
            <span className="text-base font-semibold tabular">#{folio}</span>
            <span
              className={cx(
                'rounded-sm px-2 py-0.5 text-xs font-bold uppercase',
                fresh ? 'bg-primary text-white' : 'border border-primary text-primary',
              )}
            >
              {fresh ? 'Nuevo' : 'En preparación'}
            </span>
          </span>
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base">
          {where.detail && <span className="font-semibold">{where.detail}</span>}
          {where.detail && <span aria-hidden>·</span>}
          <span>{order.waiterName}</span>
          {order.roundNumber >= 2 && (
            <span className="rounded-sm bg-accent px-2 py-0.5 text-sm font-bold text-primary">
              ADICIONAL · ronda {order.roundNumber}
            </span>
          )}
        </p>
        {(order.viaQr || order.syncedLate) && (
          <p className="flex flex-wrap gap-2">
            {order.viaQr && (
              <span className="inline-flex items-center gap-1 rounded-sm bg-warning px-2 py-0.5 text-sm font-bold text-primary">
                <QrCode aria-hidden className="size-4" />
                POR QR: aún no llega del servidor
              </span>
            )}
            {order.syncedLate && (
              <span className="rounded-sm bg-accent px-2 py-0.5 text-sm font-bold text-primary">
                LLEGÓ TARDE: ya salió impreso
              </span>
            )}
          </p>
        )}
      </header>

      <ul className="flex flex-col divide-y divide-surface">
        {order.items.map((i) => {
          const cancelled = i.status === 'CANCELADO';
          const ready = i.status === 'LISTO' || i.status === 'ENTREGADO';
          const canMark = !cancelled && !ready;
          const done = ready || cancelled;
          return (
            <li key={i.id}>
              <button
                type="button"
                disabled={!canMark || busy}
                onClick={() => onItemReady(i.id)}
                aria-label={`${i.quantity} ${i.productName}${cancelled ? ', cancelado' : ready ? ', listo' : ', tocar para marcar listo'}`}
                className={cx(
                  'flex min-h-14 w-full items-start gap-3 px-3 py-2 text-left',
                  canMark && 'hover:bg-surface active:bg-surface',
                  done && 'bg-surface/60',
                )}
              >
                <span
                  className={cx(
                    'w-9 shrink-0 text-xl font-bold tabular',
                    done && 'text-secondary line-through',
                  )}
                >
                  {i.quantity}×
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={cx(
                      'text-lg leading-snug font-bold',
                      done && 'text-secondary line-through',
                    )}
                  >
                    {i.productName}
                  </span>
                  {(i.modifiers.length > 0 || i.components.length > 0) && (
                    <span className="mt-0.5 flex flex-col border-l-2 border-accent pl-3">
                      {i.modifiers.map((m) => (
                        <span key={m.modifierId} className="text-base font-semibold">
                          {m.name}
                        </span>
                      ))}
                      {i.components.map((c) => (
                        <span key={`${c.comboGroupId}-${c.productId}`} className="text-base">
                          <span className="font-semibold">{c.name}</span>
                          {c.modifiers.length > 0 &&
                            ` · ${c.modifiers.map((m) => m.name).join(', ')}`}
                        </span>
                      ))}
                    </span>
                  )}
                  {i.note && (
                    <span className="mt-1.5 flex items-start gap-2 rounded-sm border-l-4 border-warning bg-surface px-2 py-1 text-base font-bold">
                      <MessageSquareText aria-hidden className="mt-0.5 size-5 shrink-0" />
                      <span className="min-w-0">{i.note}</span>
                    </span>
                  )}
                  {cancelled && (
                    <span className="mt-1 flex items-center gap-1 text-lg font-bold text-error">
                      <X aria-hidden className="size-5" />
                      CANCELADO
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 flex-col items-center pt-0.5">
                  {ready ? (
                    <>
                      <CircleCheck aria-hidden className="size-7 text-success" />
                      <span className="text-xs font-bold">Listo</span>
                    </>
                  ) : canMark ? (
                    <Circle aria-hidden className="size-7 text-secondary" />
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-auto flex flex-col gap-2 p-3">
        {fresh && (
          <Button size="lg" fullWidth icon={<ChefHat />} loading={busy} onClick={onAccept}>
            Aceptar
          </Button>
        )}
        {order.status === 'EN_PREPARACION' && live.length > 0 && (
          <Button size="lg" fullWidth icon={<Check />} loading={busy} onClick={onReady}>
            Pedido listo
          </Button>
        )}
      </div>
    </article>
  );
}
