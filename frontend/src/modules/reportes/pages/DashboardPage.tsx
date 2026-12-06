// Dashboard del día (Docs/12 §2, RF-150 a RF-153): cada indicador contra el mismo día de la semana
// anterior hasta la misma hora. Se actualiza cada 60 s. El mesero ve solo sus mesas.
import type { Compared, Dashboard } from '@mise/shared/contracts/reports';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { useRegional } from '../../../core/config/index.js';
import { formatMoney, formatTime, type Regional } from '../../../core/format/index.js';
import { hasPermission, useSession } from '../../../core/session/index.js';
import { Card } from '../../../core/ui/index.js';
import { useDashboard } from '../api/reports-api.js';
import { formatDuration } from '../hooks/cells.js';

const WEEKDAY = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: 'UTC' });

/** "el domingo pasado" para el día de negocio de hoy */
const lastWeekDay = (businessDate: string) =>
  `el ${WEEKDAY.format(new Date(`${businessDate}T00:00:00Z`))} pasado`;

function Change({
  c,
  label,
  lowerIsBetter = false,
}: {
  c: Compared;
  label: string;
  lowerIsBetter?: boolean;
}) {
  if (c.changePct === null)
    return <p className="text-sm text-secondary">Sin datos de {label} para comparar</p>;
  const up = c.changePct > 0;
  const Icon = c.changePct === 0 ? Minus : up ? TrendingUp : TrendingDown;
  const sign = up ? '+' : '';
  // El color solo acompaña: el signo y el texto dicen si subió o bajó (Docs/18 §4.2)
  const good = c.changePct === 0 ? null : up !== lowerIsBetter;
  return (
    <p className="flex items-center gap-1.5 text-sm text-secondary">
      <Icon
        aria-hidden
        className={good === null ? 'size-4' : good ? 'size-4 text-success' : 'size-4 text-error'}
      />
      <span>
        <span className="font-semibold text-primary tabular-nums">
          {sign}
          {c.changePct.toFixed(1)} %
        </span>{' '}
        vs. {label}
      </span>
    </p>
  );
}

function Kpi({
  title,
  value,
  compared,
  label,
}: {
  title: string;
  value: string;
  compared: Compared;
  label: string;
}) {
  return (
    <Card className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-secondary">{title}</h3>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <Change c={compared} label={label} />
    </Card>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card variant="outlined" className="flex flex-col gap-4">
      <h3 className="text-lg font-bold">{title}</h3>
      {children}
    </Card>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-semibold text-secondary">{label}</span>
      <span className="text-xl font-bold tabular-nums">{value}</span>
      {hint}
    </div>
  );
}

function Payments({ d, regional }: { d: Dashboard; regional: Regional }) {
  const max = Math.max(...d.paymentsByMethod.map((p) => Number(p.amount)), 0);
  if (d.paymentsByMethod.length === 0)
    return <p className="text-base text-secondary">Todavía no hay cobros hoy.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {d.paymentsByMethod.map((p) => (
        <li key={p.method} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-base font-semibold">{p.method}</span>
            <span className="text-base font-semibold tabular-nums">
              {formatMoney(p.amount, regional)}
            </span>
          </div>
          <div className="h-2 rounded-full bg-surface" aria-hidden>
            <div
              className="h-2 rounded-full bg-primary"
              style={{ width: `${max > 0 ? (Number(p.amount) / max) * 100 : 0}%` }}
            />
          </div>
          <span className="text-sm text-secondary">
            {p.count === 1 ? '1 pago' : `${p.count} pagos`}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DashboardPage() {
  const session = useSession();
  const canSee =
    hasPermission(session, 'dashboard.view_all') || hasPermission(session, 'dashboard.view_own');
  // Quien solo ve reportes empieza en el catálogo
  if (!canSee) return <Navigate to="/reportes/catalogo" replace />;
  return <Today />;
}

function Today() {
  const { data: d, isPending, error, dataUpdatedAt } = useDashboard();
  const regional = useRegional();

  if (isPending) return <p className="text-base text-secondary">Cargando el día…</p>;
  if (error || !d) return <p role="alert">No se pudo cargar el dashboard. Se reintenta solo.</p>;

  const vs = lastWeekDay(d.businessDate);
  const money = (v: string) => formatMoney(v, regional);
  const day = new Intl.DateTimeFormat(regional.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${d.businessDate}T00:00:00Z`));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-bold first-letter:uppercase">{day}</h2>
          <p className="text-base text-secondary">
            {d.scope === 'OWN' ? 'Solo tus mesas. ' : ''}Comparado con {vs} hasta la misma hora.
          </p>
        </div>
        <p className="text-sm text-secondary" aria-live="polite">
          Actualizado a las {formatTime(new Date(dataUpdatedAt).toISOString(), regional)}
        </p>
      </header>

      <section
        aria-label="Indicadores del día"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Kpi title="Ventas" value={money(d.sales.value)} compared={d.sales} label={vs} />
        <Kpi title="Órdenes" value={d.orders.value} compared={d.orders} label={vs} />
        <Kpi
          title="Ticket promedio"
          value={money(d.avgTicket.value)}
          compared={d.avgTicket}
          label={vs}
        />
        <Kpi title="Comensales" value={d.guests.value} compared={d.guests} label={vs} />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Section title="Cobrado por método">
          <Payments d={d} regional={regional} />
          {d.tips !== null && (
            <p className="text-base">
              Propinas: <span className="font-semibold tabular-nums">{money(d.tips)}</span>
            </p>
          )}
        </Section>

        <Section title="En este momento">
          <div className="grid grid-cols-3 gap-4">
            <Stat label="Mesas abiertas" value={String(d.openTables)} />
            <Stat label="Para llevar" value={String(d.openTakeaway)} />
            <Stat label="En cocina" value={String(d.ordersInKitchen)} />
          </div>
          <div className="grid grid-cols-2 gap-4 border-t border-accent pt-4">
            <Stat
              label="Preparación promedio"
              value={d.prepAvg.value === '0' ? '—' : formatDuration(Number(d.prepAvg.value))}
              hint={
                d.prepAvg.value !== '0' && (
                  <Change c={d.prepAvg} label="la semana pasada" lowerIsBetter />
                )
              }
            />
            <Stat
              label="Entrega promedio"
              value={
                d.deliveryAvg.value === '0' ? '—' : formatDuration(Number(d.deliveryAvg.value))
              }
              hint={
                d.deliveryAvg.value !== '0' && (
                  <Change c={d.deliveryAvg} label="la semana pasada" lowerIsBetter />
                )
              }
            />
          </div>
        </Section>

        <Section title="Lo más vendido">
          {d.topProducts.length === 0 ? (
            <p className="text-base text-secondary">Todavía no hay ventas hoy.</p>
          ) : (
            <ol className="flex flex-col divide-y divide-surface">
              {d.topProducts.map((p) => (
                <li key={p.product} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0 truncate text-base font-semibold">{p.product}</span>
                  <span className="shrink-0 text-sm text-secondary tabular-nums">
                    {Number(p.quantity)} u., {money(p.amount)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>

      <Section title="Control del día">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Stat
            label="Cancelaciones"
            value={`${d.cancellations.count.value}, ${money(d.cancellations.amount.value)}`}
            hint={<Change c={d.cancellations.amount} label={vs} lowerIsBetter />}
          />
          <Stat
            label="Descuentos"
            value={`${d.discounts.count.value}, ${money(d.discounts.amount.value)}`}
            hint={<Change c={d.discounts.amount} label={vs} lowerIsBetter />}
          />
          <Stat label="Cuentas reabiertas" value={String(d.reopens)} />
        </div>
      </Section>
    </div>
  );
}
