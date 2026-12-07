// Un reporte (Docs/12 §3): filtros, avisos, tabla con totales y descarga en Excel o CSV (RF-172,
// permiso reports.export). Los filtros viven en la URL.
import { ArrowLeft, FileSpreadsheet, FileText } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useRegional } from '../../../core/config/index.js';
import { hasPermission, useSession } from '../../../core/session/index.js';
import { Button } from '../../../core/ui/index.js';
import {
  exportReport,
  useReport,
  useReportCatalog,
  useReportOptions,
  type ReportParams,
} from '../api/reports-api.js';
import { ReportFilters } from '../components/ReportFilters.js';
import { ReportTable } from '../components/ReportTable.js';
import { formatCell } from '../hooks/cells.js';
import { periodRange, type Period } from '../hooks/periods.js';

/** Periodo con el que abre cada reporte si la URL no dice otro */
const DEFAULT_PERIOD: Record<string, Period> = { 'RPT-011': 'thisYear', 'RPT-032': 'thisMonth' };
/** Filtros que pasan tal cual a la API */
const PASS = [
  'branchId',
  'groupBy',
  'orderType',
  'categoryId',
  'waiterId',
  'registerId',
  'status',
  'userId',
  'action',
  'compareFrom',
  'compareTo',
  'onlyBelowTarget',
];

export function ReportPage() {
  const { code = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const session = useSession();
  const regional = useRegional();
  const catalog = useReportCatalog();
  const options = useReportOptions();
  const [downloading, setDownloading] = useState<'csv' | 'xlsx' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const info = catalog.data?.find((r) => r.code === code);
  const values = Object.fromEntries(search.entries());
  const period: Period =
    (values['period'] as Period | undefined) ?? DEFAULT_PERIOD[code] ?? 'today';
  const today = options.data?.businessDate;

  // Los parámetros de la API: el periodo se vuelve from/to sobre el día de negocio de hoy
  let params: ReportParams | null = null;
  if (today && info) {
    const range =
      period === 'custom'
        ? { from: values['from'] ?? today, to: values['to'] ?? today }
        : periodRange(period, today);
    params = { ...range, ...Object.fromEntries(PASS.map((k) => [k, values[k] ?? ''])) };
  }
  const report = useReport(code, params);

  const change = (key: string, value: string) => {
    const next = new URLSearchParams(search);
    if (key === 'period' && value === 'custom' && params) {
      // Al pasar a personalizado se parte del rango que se estaba viendo
      next.set('from', params['from']!);
      next.set('to', params['to']!);
    }
    if (value === '') next.delete(key);
    else next.set(key, value);
    setSearch(next, { replace: true });
  };

  const download = async (format: 'csv' | 'xlsx') => {
    if (!params) return;
    setDownloading(format);
    setDownloadError(null);
    try {
      await exportReport(code, params, format);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : 'No se pudo descargar');
    } finally {
      setDownloading(null);
    }
  };

  if (catalog.isPending || options.isPending)
    return <p className="text-base text-secondary">Cargando…</p>;
  if (!info)
    return (
      <div className="flex flex-col gap-3">
        <p role="alert">Ese reporte no existe o tu rol no lo puede ver.</p>
        <Link to="/reportes/catalogo">Volver a los reportes</Link>
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          to="/reportes/catalogo"
          className="flex w-fit min-h-12 items-center gap-2 text-base font-semibold text-secondary no-underline hover:text-primary"
        >
          <ArrowLeft aria-hidden className="size-5" />
          Reportes
        </Link>
        <h2 className="text-xl font-bold">{info.title}</h2>
        <p className="max-w-3xl text-base text-secondary">{info.description}</p>
      </div>

      {options.data && (
        <ReportFilters
          filters={info.filters}
          options={options.data}
          values={{ ...values, period }}
          onChange={change}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-accent pt-4">
        <p className="text-base font-semibold" aria-live="polite">
          {report.isFetching
            ? 'Calculando…'
            : params && info.filters.includes('period')
              ? `Del ${formatCell('date', params['from']!, regional)} al ${formatCell('date', params['to']!, regional)}`
              : ''}
        </p>
        {hasPermission(session, 'reports.export') && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              icon={<FileSpreadsheet />}
              loading={downloading === 'xlsx'}
              disabled={!report.data}
              onClick={() => void download('xlsx')}
            >
              Descargar Excel
            </Button>
            <Button
              variant="outline"
              icon={<FileText />}
              loading={downloading === 'csv'}
              disabled={!report.data}
              onClick={() => void download('csv')}
            >
              Descargar CSV
            </Button>
          </div>
        )}
      </div>
      {downloadError && <p role="alert">{downloadError}</p>}

      {report.error && (
        <p role="alert" className="rounded-md border-2 border-error bg-background px-4 py-3">
          {report.error.message}
        </p>
      )}
      {!report.data && !report.error && (
        <div aria-hidden className="flex flex-col gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-10 rounded-md bg-surface motion-safe:animate-pulse" />
          ))}
        </div>
      )}
      {report.data && (
        <>
          {report.data.notes.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-md bg-surface px-4 py-3 text-base">
              {report.data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <ReportTable report={report.data} />
        </>
      )}
    </div>
  );
}
