// Tarjeta de una mesa en el mapa (RF-109, Docs/18 §5.1 y §6c): color + ícono + texto, nunca solo
// color. Ocupada: tiempo desde que se abrió (aviso a 60 min, alerta a 90) y lo que falta cobrar.
// Libre: menos peso visual, para que resalte lo que pide atención. "Lista para entregar" es lo
// más visible.
import type { FloorTable } from '@mise/shared/contracts/floor';
import {
  Armchair,
  BellRing,
  ChefHat,
  Clock,
  Hourglass,
  Link2,
  Lock,
  Receipt,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { cx, elapsedLabel, elapsedLevel, elapsedMinutes } from '../../../core/ui/index.js';

/** Umbrales de la mesa en minutos (Docs/18 §6c, valores de Square como referencia, SC-76). */
export const TABLE_WARN_MIN = 60;
export const TABLE_LATE_MIN = 90;

const STATE = {
  LIBRE: {
    label: 'Libre',
    Icon: Armchair,
    card: 'bg-background border border-dashed border-accent text-primary',
  },
  OCUPADA: {
    label: 'Ocupada',
    Icon: Users,
    card: 'bg-secondary border-2 border-secondary text-white',
  },
  UNIDA: {
    label: 'Unida',
    Icon: Link2,
    card: 'bg-surface border-2 border-dashed border-secondary text-primary',
  },
  // Docs/18 §5.1 propone texto accent; se usa primary para cumplir el contraste (SC-37)
  BLOQUEADA: {
    label: 'Bloqueada',
    Icon: Lock,
    card: 'bg-surface border-2 border-surface text-primary',
  },
} as const;

/** Docs/18 §5.1 (reasignado a Deniscito, doc 17 §3.1). Siempre con texto e ícono. */
const SERVICE = {
  EN_COCINA: {
    label: 'En cocina',
    Icon: ChefHat,
    card: 'bg-surface border-2 border-warning text-primary',
  },
  LISTA: {
    label: 'Lista para entregar',
    Icon: BellRing,
    // Lo más visible del mapa: verde, campana y un anillo alrededor
    card: 'bg-success border-2 border-success text-white ring-2 ring-success ring-offset-2 ring-offset-background',
  },
  PRECUENTA: {
    label: 'Pre-cuenta impresa',
    Icon: Receipt,
    card: 'bg-accent border-2 border-accent text-primary',
  },
} as const;

export interface TableCardProps {
  table: FloorTable;
  /** Mesa de otro mesero: se ve, pero se marca */
  isMine: boolean;
  onSelect: (table: FloorTable) => void;
  /** Hora actual para el tiempo de la mesa (useNow); por defecto, ahora */
  now?: number;
  /** Lo que falta cobrar ya con formato de moneda ("Q245.00"); null si no hay nada */
  pending?: string | null;
}

export function TableCard({ table, isMine, onSelect, now, pending }: TableCardProps) {
  const { label, Icon, card } =
    table.status === 'OCUPADA' && table.service ? SERVICE[table.service] : STATE[table.status];
  const occ = table.occupancy;
  const blocked = table.status === 'BLOQUEADA';
  const busy = table.status === 'OCUPADA' && occ !== null;
  const minutes = busy ? elapsedMinutes(occ.openedAt, now ?? Date.now()) : 0;
  const level = elapsedLevel(minutes, TABLE_WARN_MIN, TABLE_LATE_MIN);
  const time = elapsedLabel(minutes);
  const detail =
    table.status === 'UNIDA' && table.joinedTo
      ? `Unida a ${table.joinedTo.tableName}`
      : occ
        ? `${occ.guests} ${occ.guests === 1 ? 'persona' : 'personas'}`
        : `${table.capacity} lugares`;
  const spoken = [
    `Mesa ${table.name}, ${label}`,
    detail,
    busy ? `Abierta hace ${time}${level === 'late' ? ', demorada' : ''}` : null,
    busy && pending ? `Por cobrar ${pending}` : null,
    occ ? `Atiende ${occ.waiterName}` : null,
  ]
    .filter(Boolean)
    .join('. ');

  if (table.status === 'LIBRE') {
    return (
      <button
        type="button"
        onClick={() => onSelect(table)}
        aria-label={spoken}
        className={cx(
          'flex h-full min-h-24 w-full flex-col items-start justify-between gap-1 rounded-md p-3 text-left',
          'transition-transform duration-150 ease-out hover:bg-surface active:scale-[0.97]',
          card,
        )}
      >
        <span className="flex w-full items-start justify-between gap-2">
          <span className="text-xl font-semibold leading-none tabular">{table.name}</span>
          <Icon aria-hidden className="size-5 shrink-0 text-secondary" />
        </span>
        <span className="text-sm text-secondary">
          {label} · {detail}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={blocked}
      aria-disabled={blocked || undefined}
      onClick={() => onSelect(table)}
      aria-label={spoken}
      className={cx(
        'flex h-full min-h-32 w-full flex-col items-start gap-1 rounded-md p-3 text-left',
        'transition-transform duration-150 ease-out active:scale-[0.97]',
        blocked && 'cursor-not-allowed active:scale-100',
        card,
      )}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="text-2xl font-bold leading-none tabular">{table.name}</span>
        <Icon
          aria-hidden
          className={cx('shrink-0', table.service === 'LISTA' ? 'size-7' : 'size-5')}
        />
      </span>
      <span className="text-sm font-bold">{label}</span>
      <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2 text-sm">
        <span>{detail}</span>
        {busy && pending && <span className="text-base font-bold tabular">{pending}</span>}
      </span>
      {busy && <TimeChip level={level} time={time} />}
      {busy && (
        <span className="w-full truncate text-xs font-semibold">
          {isMine ? 'Tuya' : occ.waiterName}
        </span>
      )}
    </button>
  );
}

/** Tiempo de la mesa: normal, aviso (60 min) o alerta (90 min), con ícono y texto distintos. */
function TimeChip({ level, time }: { level: 'ok' | 'warn' | 'late'; time: string }) {
  if (level === 'ok')
    return (
      <span className="mt-auto flex items-center gap-1 pt-1 text-sm font-semibold tabular">
        <Clock aria-hidden className="size-4 shrink-0" />
        {time}
      </span>
    );
  if (level === 'warn')
    return (
      <span className="mt-auto flex items-center gap-1 rounded-sm bg-warning px-2 py-0.5 text-sm font-bold text-primary tabular">
        <Hourglass aria-hidden className="size-4 shrink-0" />
        {time}
      </span>
    );
  return (
    <span className="mt-auto flex items-center gap-1 whitespace-nowrap rounded-sm border-2 border-error bg-background px-1.5 py-0.5 text-sm font-bold text-primary tabular">
      <TriangleAlert aria-hidden className="size-4 shrink-0 text-error" />
      <span className="text-xs uppercase">Demora</span> {time}
    </span>
  );
}
