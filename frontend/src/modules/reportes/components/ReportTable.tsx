// Tabla de un reporte: encabezado fijo, cifras a la derecha con números tabulares y la fila de
// totales al pie. Las tablas anchas se desplazan de lado dentro de su caja (no toda la página).
import type { ReportResult } from '@mise/shared/contracts/reports';
import { useRegional } from '../../../core/config/index.js';
import { cx } from '../../../core/ui/index.js';
import { formatCell, isNumeric } from '../hooks/cells.js';

export function ReportTable({ report }: { report: ReportResult }) {
  const regional = useRegional();
  if (report.rows.length === 0)
    return (
      <p className="rounded-md bg-surface px-4 py-6 text-base text-secondary">
        No hay datos en este periodo. Prueba con otro periodo o quita algún filtro.
      </p>
    );

  const cell = (type: (typeof report.columns)[number]['type']) =>
    cx(
      'px-3 py-2 align-top',
      isNumeric(type)
        ? 'text-right tabular-nums whitespace-nowrap'
        : type === 'date' || type === 'datetime'
          ? 'text-left whitespace-nowrap'
          : 'text-left',
    );

  return (
    <div className="overflow-x-auto rounded-md border border-surface">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{report.title}</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {report.columns.map((c) => (
              <th key={c.key} scope="col" className={cx(cell(c.type), 'font-semibold')}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface">
          {report.rows.map((row, i) => (
            <tr key={i} className="hover:bg-surface/50">
              {report.columns.map((c) => (
                <td key={c.key} className={cell(c.type)}>
                  {formatCell(c.type, row[c.key] ?? null, regional)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {report.totals && (
          <tfoot className="border-t-2 border-primary font-bold">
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
