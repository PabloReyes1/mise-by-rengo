// Catálogo de reportes (RF-170): todos en una sola sección, con buscador, agrupados como en Docs/12.
// Solo aparecen los que el rol puede ver (💰 reports.financial, 🔒 reports.audit).
import { REPORT_GROUP_LABEL, REPORT_GROUPS } from '@mise/shared/contracts/reports';
import { ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, TextInput } from '../../../core/ui/index.js';
import { useReportCatalog } from '../api/reports-api.js';

/** Sin acentos ni mayúsculas, para buscar "camara" y encontrar "cámara" */
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function CatalogPage() {
  const { data, isPending, error } = useReportCatalog();
  const [search, setSearch] = useState('');

  if (isPending) return <p className="text-base text-secondary">Cargando reportes…</p>;
  if (error || !data) return <p role="alert">No se pudo cargar la lista de reportes.</p>;

  const words = plain(search).split(/\s+/).filter(Boolean);
  const shown = data.filter((r) => {
    const text = plain(`${r.code} ${r.title} ${r.description}`);
    return words.every((w) => text.includes(w));
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-bold">Reportes</h2>
        <p className="text-base text-secondary">
          Elige un reporte para ver sus filtros, la tabla y descargarlo en Excel o CSV.
        </p>
      </header>
      <div className="relative max-w-md">
        <TextInput
          label="Buscar"
          type="search"
          placeholder="Ej. propinas, mesero, cancelaciones"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Search
          aria-hidden
          className="pointer-events-none absolute right-3 bottom-3.5 size-5 text-secondary"
        />
      </div>

      {shown.length === 0 && (
        <p className="rounded-md bg-surface px-4 py-6 text-base text-secondary">
          Ningún reporte coincide con “{search}”.
        </p>
      )}

      {REPORT_GROUPS.map((group) => {
        const reports = shown.filter((r) => r.group === group);
        if (reports.length === 0) return null;
        return (
          <section key={group} className="flex flex-col gap-2">
            <h3 className="text-lg font-bold">{REPORT_GROUP_LABEL[group]}</h3>
            <ul className="flex flex-col divide-y divide-surface rounded-md border border-surface bg-background">
              {reports.map((r) => (
                <li key={r.code}>
                  <Link
                    to={`/reportes/${r.code}`}
                    className="flex min-h-16 items-center gap-4 px-4 py-3 text-primary no-underline hover:bg-surface"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold">{r.title}</span>
                        {r.financial && <Badge>Financiero</Badge>}
                        {r.audit && <Badge>Auditoría</Badge>}
                      </span>
                      <span className="text-sm text-secondary">{r.description}</span>
                    </div>
                    <span className="hidden text-sm text-secondary tabular-nums sm:block">
                      {r.code}
                    </span>
                    <ChevronRight aria-hidden className="size-5 shrink-0 text-secondary" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
