// Bloques de una respuesta del asistente (Docs/10 §9): KPIs, gráfica, tabla y notas. No hay librería
// de gráficas en el proyecto: barras y líneas en SVG/CSS con los colores de serie del doc 18 §5.4, el
// valor siempre escrito (el color nunca es lo único) y la tabla como respaldo.
import type { AiBlock, AiRow, Cell, ValueFormat } from '@mise/shared/contracts/ai';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useState } from 'react';
import { useRegional } from '../../../core/config/index.js';
import { formatMoney, type Regional } from '../../../core/format/index.js';
import { Button, cx } from '../../../core/ui/index.js';
import { EMPTY } from '../hooks/cells.js';

/** Colores de serie en el orden del doc 18 §5.4 */
const SERIES = [
  { bar: 'bg-primary', fill: 'fill-primary', stroke: 'stroke-primary' },
  { bar: 'bg-secondary', fill: 'fill-secondary', stroke: 'stroke-secondary' },
  { bar: 'bg-accent', fill: 'fill-accent', stroke: 'stroke-accent' },
  { bar: 'bg-surface border border-primary', fill: 'fill-surface', stroke: 'stroke-primary' },
];
const seriesColor = (i: number) => SERIES[i % SERIES.length]!;

export function formatValue(
  value: Cell | undefined,
  format: ValueFormat,
  regional: Regional,
): string {
  if (value === null || value === undefined || value === '') return EMPTY;
  const n = Number(value);
  switch (format) {
    case 'money':
      return Number.isFinite(n) ? formatMoney(n.toFixed(2), regional) : String(value);
    case 'number':
      return Number.isFinite(n)
        ? new Intl.NumberFormat(regional.locale, { maximumFractionDigits: 2 }).format(n)
        : String(value);
    case 'percent':
      return Number.isFinite(n)
        ? `${new Intl.NumberFormat(regional.locale, { maximumFractionDigits: 1 }).format(n)} %`
        : String(value);
    case 'date': {
      const s = String(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      return new Intl.DateTimeFormat(regional.locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${s}T00:00:00Z`));
    }
    case 'text':
      return typeof value === 'boolean' ? (value ? 'Sí' : 'No') : String(value);
  }
}

const label = (v: Cell | undefined, regional: Regional) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? formatValue(v, 'date', regional)
    : formatValue(v, 'text', regional);

const num = (v: Cell | undefined) => (typeof v === 'number' ? v : Number(v) || 0);

type ChartBlock = Extract<AiBlock, { type: 'chart' }>;

/** Barras horizontales (rankings y participación). El pastel se dibuja así, con su porcentaje. */
function HBars({ block, regional }: { block: ChartBlock; regional: Regional }) {
  const pie = block.chart === 'pie';
  const max = Math.max(
    ...block.rows.flatMap((r) => block.series.map((s) => Math.abs(num(r[s.key])))),
    0,
  );
  const total = block.rows.reduce((acc, r) => acc + num(r[block.series[0]!.key]), 0);
  return (
    <ul className="flex flex-col gap-2">
      {block.rows.map((row, i) => (
        <li key={i} className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{label(row[block.x] ?? null, regional)}</span>
          {block.series.map((s, j) => {
            const v = num(row[s.key]);
            const share = pie && total ? ` · ${((v / total) * 100).toFixed(1)} %` : '';
            return (
              <div key={s.key} className="flex items-center gap-2">
                <div className="h-4 flex-1 rounded-sm bg-background">
                  <div
                    className={cx('h-4 rounded-sm', seriesColor(j).bar)}
                    style={{ width: `${max ? Math.max(1, (Math.abs(v) / max) * 100) : 0}%` }}
                  />
                </div>
                <span className="w-36 shrink-0 text-right text-sm tabular-nums">
                  {formatValue(row[s.key] ?? null, block.format, regional)}
                  {share}
                </span>
              </div>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

const W = 640;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 36, left: 12 };

/** Barras verticales o líneas en el tiempo */
function XYChart({ block, regional }: { block: ChartBlock; regional: Regional }) {
  const values = block.rows.flatMap((r) => block.series.map((s) => num(r[s.key])));
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + innerH - ((v - min) / span) * innerH;
  const step = innerW / Math.max(block.rows.length, 1);
  const xCenter = (i: number) => PAD.left + step * i + step / 2;
  // Etiquetas del eje X: como mucho unas 8 para que no se encimen
  const every = Math.ceil(block.rows.length / 8);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-hidden>
      <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} className="stroke-accent" />
      {block.chart === 'line'
        ? block.series.map((s, j) => (
            <g key={s.key}>
              <polyline
                fill="none"
                strokeWidth={2.5}
                className={seriesColor(j).stroke}
                points={block.rows.map((r, i) => `${xCenter(i)},${y(num(r[s.key]))}`).join(' ')}
              />
              {block.rows.map((r, i) => (
                <circle
                  key={i}
                  cx={xCenter(i)}
                  cy={y(num(r[s.key]))}
                  r={3.5}
                  className={seriesColor(j).fill}
                >
                  <title>{`${label(r[block.x] ?? null, regional)}: ${formatValue(r[s.key] ?? null, block.format, regional)}`}</title>
                </circle>
              ))}
            </g>
          ))
        : block.rows.map((r, i) => {
            const groupW = step * 0.8;
            const barW = groupW / block.series.length;
            return block.series.map((s, j) => {
              const v = num(r[s.key]);
              const top = Math.min(y(v), y(0));
              return (
                <rect
                  key={`${i}-${s.key}`}
                  x={PAD.left + step * i + (step - groupW) / 2 + barW * j}
                  y={top}
                  width={Math.max(barW - 2, 1)}
                  height={Math.max(Math.abs(y(v) - y(0)), 1)}
                  rx={2}
                  className={cx(seriesColor(j).fill, j === 3 && 'stroke-primary')}
                >
                  <title>{`${label(r[block.x] ?? null, regional)}: ${formatValue(r[s.key] ?? null, block.format, regional)}`}</title>
                </rect>
              );
            });
          })}
      {block.rows.map((r, i) =>
        i % every === 0 ? (
          <text
            key={i}
            x={xCenter(i)}
            y={H - 12}
            textAnchor="middle"
            className="fill-secondary text-[11px]"
          >
            {label(r[block.x] ?? null, regional).slice(0, 14)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function Chart({ block }: { block: ChartBlock }) {
  const regional = useRegional();
  const values = block.rows.map((r) => num(r[block.series[0]!.key]));
  const top = values.length ? Math.max(...values) : 0;
  const lowest = values.length ? Math.min(...values) : 0;
  const horizontal = block.chart === 'hbar' || block.chart === 'pie';
  return (
    <figure className="flex flex-col gap-3">
      {block.title && <figcaption className="text-base font-semibold">{block.title}</figcaption>}
      {block.series.length > 1 && (
        <ul className="flex flex-wrap gap-4 text-sm" aria-label="Series">
          {block.series.map((s, j) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span aria-hidden className={cx('size-3 rounded-sm', seriesColor(j).bar)} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {horizontal ? (
        <HBars block={block} regional={regional} />
      ) : (
        <XYChart block={block} regional={regional} />
      )}
      {/* Para lectores de pantalla: lo que muestra la gráfica, en texto */}
      <p className="sr-only">
        {`${block.series.map((s) => s.label).join(', ')} por ${block.x}: máximo ${formatValue(top, block.format, regional)}, mínimo ${formatValue(lowest, block.format, regional)}, ${block.rows.length} valores. La tabla tiene el detalle.`}
      </p>
    </figure>
  );
}

const PAGE = 50;

function Table({ block }: { block: Extract<AiBlock, { type: 'table' }> }) {
  const regional = useRegional();
  const [shown, setShown] = useState(PAGE);
  const right = (f: ValueFormat) => f === 'money' || f === 'number' || f === 'percent';
  if (block.rows.length === 0)
    return <p className="text-base text-secondary">La consulta no devolvió filas.</p>;
  return (
    <div className="flex flex-col gap-2">
      {block.title && <h4 className="text-base font-semibold">{block.title}</h4>}
      <div
        tabIndex={0}
        role="region"
        aria-label={`Tabla: ${block.title ?? 'detalle'}`}
        className="max-h-[60dvh] overflow-auto rounded-md border border-accent focus-visible:outline-2 focus-visible:outline-secondary"
      >
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-surface">
            <tr>
              {block.columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cx(
                    'px-3 py-2.5 font-semibold whitespace-nowrap',
                    right(c.format) ? 'text-right' : 'text-left',
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface">
            {block.rows.slice(0, shown).map((row: AiRow, i) => (
              <tr key={i} className="even:bg-surface/40">
                {block.columns.map((c) => (
                  <td
                    key={c.key}
                    className={cx(
                      'px-3 py-2 align-top',
                      right(c.format) && 'text-right whitespace-nowrap tabular-nums',
                    )}
                  >
                    {formatValue(row[c.key] ?? null, c.format, regional)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-secondary">
        <span>
          {Math.min(shown, block.rows.length)} de {block.totalRows} filas
        </span>
        {shown < block.rows.length && (
          <Button variant="outline" onClick={() => setShown((n) => n + PAGE)}>
            Ver más
          </Button>
        )}
      </div>
    </div>
  );
}

const NOTE = {
  info: { icon: Info, cls: 'border-secondary', label: 'Nota' },
  warning: { icon: CircleAlert, cls: 'border-warning', label: 'Atención' },
  success: { icon: CircleCheck, cls: 'border-success', label: 'Bien' },
} as const;

export function AiBlocks({ blocks }: { blocks: AiBlock[] }) {
  const regional = useRegional();
  return (
    <div className="flex flex-col gap-5">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'kpis':
            return (
              <dl key={i} className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
                {b.items.map((k) => (
                  <div key={k.label} className="flex flex-col gap-1 rounded-md bg-surface p-4">
                    <dt className="text-sm text-secondary">{k.label}</dt>
                    <dd className="text-2xl font-bold tabular-nums">
                      {formatValue(k.value, k.format, regional)}
                    </dd>
                    {k.note && <dd className="text-sm text-secondary">{k.note}</dd>}
                  </div>
                ))}
              </dl>
            );
          case 'chart':
            return <Chart key={i} block={b} />;
          case 'table':
            return <Table key={i} block={b} />;
          case 'note': {
            const n = NOTE[b.tone];
            const Icon = n.icon;
            return (
              <p
                key={i}
                className={cx(
                  'flex items-start gap-2 rounded-md border-l-4 bg-surface p-3 text-base',
                  n.cls,
                )}
              >
                <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
                <span>
                  <span className="sr-only">{n.label}: </span>
                  {b.text}
                </span>
              </p>
            );
          }
        }
      })}
    </div>
  );
}
