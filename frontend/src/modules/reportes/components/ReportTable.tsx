// Tabla de un reporte: encabezado fijo, cifras a la derecha con números tabulares y la fila de
// totales al pie. La tabla se desplaza dentro de su caja (de lado y, si es larga, hacia abajo con el
// encabezado y los totales fijos), para no perder de vista qué es cada columna (Docs/18 §6c).
import type { ReportResult } from '@mise/shared/contracts/reports';
import { useRegional } from '../../../core/config/index.js';
import { cx } from '../../../core/ui/index.js';
import { formatCell, isNumeric } from '../hooks/cells.js';

export function ReportTable({ report }: { report: ReportResult }) {
  const regional = useRegional();
  if (report.rows.length === 0)
    return (
      <div className="flex flex-col items-center gap-1 rounded-md border border-dashed border-accent px-4 py-10 text-center">
        <p className="text-lg font-bold">No hay datos en este periodo</p>
        <p className="text-base text-secondary">
          Prueba con un periodo más amplio o quita algún filtro.
        </p>
      </div>
    );

  const cell = (type: (typeof report.columns)[number]['type']) =>
    cx(
      'px-3 py-2.5 align-top',
      isNumeric(type)
        ? 'text-right tabular-nums whitespace-nowrap'
        : type === 'date' || type === 'datetime'
          ? 'text-left whitespace-nowrap'
          : 'text-left',
    );

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={`Tabla: ${report.title}`}
      className="max-h-[70dvh] overflow-auto rounded-md border border-accent focus-visible:outline-2 focus-visible:outline-secondary"
    >
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{report.title}</caption>
        <thead className="sticky top-0 z-10 bg-surface shadow-[0_1px_0_var(--color-accent)]">
          <tr>
            {report.columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(cell(c.type), 'font-semibold whitespace-nowrap')}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface">
          {report.rows.map((row, i) => (
            <tr key={i} className="even:bg-surface/40 hover:bg-surface">
              {report.columns.map((c) => (
                <td key={c.key} className={cell(c.type)}>
                  {formatCell(c.type, row[c.key] ?? null, regional)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {report.totals && (
          <tfoot className="sticky bottom-0 bg-background font-bold shadow-[0_-2px_0_var(--color-primary)]">
            <tr>
              {report.columns.map((c, i) => {
                const v = report.totals![c.key] ?? null;
                // La primera columna lleva la etiqueta ("Total"), aunque sea de fechas
                const text =
                  v === null ? '' : i === 0 ? String(v) : formatCell(c.type, v, regional);
                return (
                  <td key={c.key} className={cell(c.type)}>
                    {text}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
