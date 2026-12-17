// Dashboard del día, inicio del gerente (Docs/12 §2, RF-150 a RF-153, Docs/18 §6c): cada indicador
// contra el mismo día de la semana anterior hasta la misma hora, con el cambio en signo + flecha +
// texto (el color solo acompaña). Se actualiza cada 60 s. El mesero ve solo sus mesas.
import type { Compared, Dashboard } from '@mise/shared/contracts/reports';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Ban,
  Banknote,
  ChefHat,
  Clock,
  Percent,
  Receipt,
  RotateCcw,
  ShoppingBag,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { useRegional } from '../../../core/config/index.js';
import { formatMoney, formatTime, type Regional } from '../../../core/format/index.js';
import { hasPermission, useSession } from '../../../core/session/index.js';
import { Card, cx } from '../../../core/ui/index.js';
import { useDashboard } from '../api/reports-api.js';
import { formatDuration } from '../hooks/cells.js';

const WEEKDAY = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: 'UTC' });

/** "el domingo pasado" para el día de negocio de hoy */
const lastWeekDay = (businessDate: string) =>
  `el ${WEEKDAY.format(new Date(`${businessDate}T00:00:00Z`))} pasado`;

/** Cambio contra la semana pasada: signo + flecha + texto; el color solo acompaña (Docs/18 §4.2). */
function Change({
  c,
  label,
  previous,
  lowerIsBetter = false,
}: {
  c: Compared;
  label: string;
  /** Cómo se escribe el valor anterior ("Q 554.00"); si falta, no se muestra */
  previous?: string;
  lowerIsBetter?: boolean;
}) {
  if (c.changePct === null) {
    // "de el jueves pasado" → "del jueves pasado"
    const of = label.startsWith('el ') ? `del ${label.slice(3)}` : `de ${label}`;
    return <p className="text-sm text-secondary">Sin datos {of} para comparar</p>;
  }
  const up = c.changePct > 0;
  const flat = c.changePct === 0;
  const Icon = flat ? ArrowRight : up ? ArrowUp : ArrowDown;
  const good = flat ? null : up !== lowerIsBetter;
  const word = flat ? 'Igual que' : up ? 'Sube vs.' : 'Baja vs.';
  return (
    <p className="flex items-start gap-1.5 text-sm text-secondary">
      <span
        aria-hidden
        className={cx(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-white',
          good === null ? 'bg-secondary' : good ? 'bg-success' : 'bg-error',
        )}
      >
        <Icon className="size-3" strokeWidth={3} />
      </span>
      <span>
        <span className="font-bold text-primary tabular-nums">
          {up ? '+' : ''}
          {c.changePct.toFixed(1)} %
        </span>{' '}
        <span className="sr-only">{word} </span>
        vs. {label}
        {previous !== undefined && <span className="tabular-nums"> ({previous})</span>}
      </span>
    </p>
  );
}

function Kpi({
  title,
  icon: Icon,
  value,
  hint,
  large = false,
}: {
  title: string;
  icon: LucideIcon;
  value: string;
  hint?: ReactNode;
  large?: boolean;
}) {
  return (
    <Card variant="outlined" className="flex min-w-0 flex-col gap-1.5">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-secondary">
        <Icon aria-hidden className="size-4 shrink-0" />
        {title}
      </h3>
      <p
        className={cx(
          'font-bold tabular-nums break-words',
          large ? 'text-xl sm:text-2xl' : 'text-xl',
        )}
      >
        {value}
      </p>
      {hint}
    </Card>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card variant="outlined" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-bold">{title}</h3>
        {action}
      </div>
      {children}
    </Card>
  );
}

function Payments({ d, regional }: { d: Dashboard; regional: Regional }) {
  const max = Math.max(...d.paymentsByMethod.map((p) => Number(p.amount)), 0);
  if (d.paymentsByMethod.length === 0)
    return (
      <p className="text-base text-secondary">
        Todavía no hay cobros hoy. Aquí verás cuánto entra por cada método.
      </p>
    );
  return (
    <ul className="flex flex-col gap-3">
      {d.paymentsByMethod.map((p) => (
        <li key={p.method} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-base font-semibold">{p.method}</span>
            <span className="text-base font-bold tabular-nums">
              {formatMoney(p.amount, regional)}
            </span>
          </div>
          <div className="h-2 rounded-full bg-surface" aria-hidden>
            <div
              className="h-2 rounded-full bg-primary"
              style={{ width: `${max > 0 ? (Number(p.amount) / max) * 100 : 0}%` }}
            />
          </div>
          <span className="text-sm text-secondary tabular-nums">
            {p.count === 1 ? '1 pago' : `${p.count} pagos`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Esqueleto mientras carga: la misma forma que el dashboard, sin saltos al llegar los datos. */
function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <p className="sr-only" role="status">
        Cargando el día…
      </p>
      <div className="flex flex-col gap-2" aria-hidden>
        <div className="h-8 w-64 rounded-md bg-surface motion-safe:animate-pulse" />
        <div className="h-5 w-80 max-w-full rounded-md bg-surface motion-safe:animate-pulse" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-md bg-surface motion-safe:animate-pulse" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-56 rounded-md bg-surface motion-safe:animate-pulse" />
        ))}
      </div>
    </div>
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

  if (isPending) return <Loading />;
  if (error || !d)
    return (
      <p role="alert" className="rounded-md border-2 border-error bg-background px-4 py-3">
        No se pudo cargar el dashboard. Se vuelve a intentar solo en un momento.
      </p>
    );

  const vs = lastWeekDay(d.businessDate);
  const money = (v: string) => formatMoney(v, regional);
  const duration = (c: Compared) => (c.value === '0' ? '—' : formatDuration(Number(c.value)));
  const day = new Intl.DateTimeFormat(regional.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${d.businessDate}T00:00:00Z`));
  const plural = (n: string | number, one: string, many: string) =>
    `${n} ${Number(n) === 1 ? one : many}`;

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

      <section aria-label="Ventas del día" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          title="Ventas de hoy"
          icon={Banknote}
          value={money(d.sales.value)}
          large
          hint={<Change c={d.sales} label={vs} previous={money(d.sales.previous)} />}
        />
        <Kpi
          title="Ticket promedio"
          icon={Receipt}
          value={money(d.avgTicket.value)}
          large
          hint={<Change c={d.avgTicket} label={vs} previous={money(d.avgTicket.previous)} />}
        />
        <Kpi
          title="Cubiertos"
          icon={Users}
          value={d.guests.value}
          large
          hint={<Change c={d.guests} label={vs} previous={d.guests.previous} />}
        />
        <Kpi
          title="Órdenes"
          icon={UtensilsCrossed}
          value={d.orders.value}
          large
          hint={<Change c={d.orders} label={vs} previous={d.orders.previous} />}
        />
      </section>

      <section aria-labelledby="dash-now" className="flex flex-col gap-3">
        <h3 id="dash-now" className="text-lg font-bold">
          En este momento
        </h3>
        <div className="grid grid-cols-2 gap-3 max-md:[&>:last-child]:col-span-2 md:grid-cols-3 lg:grid-cols-5">
          <Kpi title="Mesas abiertas" icon={UtensilsCrossed} value={String(d.openTables)} />
          <Kpi title="Para llevar" icon={ShoppingBag} value={String(d.openTakeaway)} />
          <Kpi title="En cocina" icon={ChefHat} value={String(d.ordersInKitchen)} />
          <Kpi
            title="Preparación promedio"
            icon={Clock}
            value={duration(d.prepAvg)}
            hint={
              d.prepAvg.value !== '0' && (
                <Change c={d.prepAvg} label="la semana pasada" lowerIsBetter />
              )
            }
          />
          <Kpi
            title="Entrega promedio"
            icon={Clock}
            value={duration(d.deliveryAvg)}
            hint={
              d.deliveryAvg.value !== '0' && (
                <Change c={d.deliveryAvg} label="la semana pasada" lowerIsBetter />
              )
            }
          />
        </div>
      </section>

      <section aria-labelledby="dash-control" className="flex flex-col gap-3">
        <h3 id="dash-control" className="text-lg font-bold">
          Control del día
        </h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            title="Cancelaciones"
            icon={Ban}
            value={money(d.cancellations.amount.value)}
            hint={
              <>
                <p className="text-sm tabular-nums">
                  {plural(d.cancellations.count.value, 'cancelación', 'cancelaciones')}
                </p>
                <Change
                  c={d.cancellations.amount}
                  label={vs}
                  previous={money(d.cancellations.amount.previous)}
                  lowerIsBetter
                />
              </>
            }
          />
          <Kpi
            title="Descuentos"
            icon={Percent}
            value={money(d.discounts.amount.value)}
            hint={
              <>
                <p className="text-sm tabular-nums">
                  {plural(d.discounts.count.value, 'descuento', 'descuentos')}
                </p>
                <Change
                  c={d.discounts.amount}
                  label={vs}
                  previous={money(d.discounts.amount.previous)}
                  lowerIsBetter
                />
              </>
            }
          />
          <Kpi
            title="Cuentas reabiertas"
            icon={RotateCcw}
            value={String(d.reopens)}
            hint={<p className="text-sm text-secondary">Revisar si no son correcciones.</p>}
          />
          {d.tips !== null && (
            <Kpi
              title="Propinas"
              icon={Banknote}
              value={money(d.tips)}
              hint={<p className="text-sm text-secondary">Cobradas hoy, aparte de las ventas.</p>}
            />
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Cobrado por método">
          <Payments d={d} regional={regional} />
        </Section>

        <Section
          title="Lo más vendido"
          action={
            <Link
              to="/reportes/catalogo"
              className="flex min-h-12 items-center text-base font-semibold text-secondary underline"
            >
              Ver reportes
            </Link>
          }
        >
          {d.topProducts.length === 0 ? (
            <p className="text-base text-secondary">
              Todavía no hay ventas hoy. Los productos más pedidos aparecen aquí.
            </p>
          ) : (
            <ol className="flex flex-col divide-y divide-surface">
              {d.topProducts.map((p, n) => (
                <li key={p.product} className="flex items-baseline gap-3 py-2">
                  <span className="w-5 shrink-0 text-sm font-bold text-secondary tabular-nums">
                    {n + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-base font-semibold">
                    {p.product}
                  </span>
                  <span className="shrink-0 text-sm text-secondary tabular-nums">
                    {Number(p.quantity)} u.
                  </span>
                  <span className="w-24 shrink-0 text-right text-base font-semibold tabular-nums">
                    {money(p.amount)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </div>
  );
}
