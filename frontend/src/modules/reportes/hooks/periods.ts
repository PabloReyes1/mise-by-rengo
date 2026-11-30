// Periodos de los filtros (Docs/12 §1): se calculan sobre el día de negocio de hoy que da el
// servidor (con la hora de corte), no sobre el reloj del dispositivo.

export const PERIODS = [
  ['today', 'Hoy'],
  ['yesterday', 'Ayer'],
  ['thisWeek', 'Esta semana'],
  ['lastWeek', 'Semana pasada'],
  ['thisMonth', 'Este mes'],
  ['lastMonth', 'Mes pasado'],
  ['last7', 'Últimos 7 días'],
  ['last30', 'Últimos 30 días'],
  ['last90', 'Últimos 90 días'],
  ['thisYear', 'Este año'],
  ['all', 'Histórico'],
  ['custom', 'Personalizado'],
] as const;
export type Period = (typeof PERIODS)[number][0];

/** Desde cuándo cuenta "Histórico" */
const BEGINNING = '2020-01-01';

const DAY = 86_400_000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(parse(d) + n * DAY);

/** Lunes de la semana de `d` (la semana empieza en lunes, como date_trunc('week')). */
function monday(d: string): string {
  const weekday = new Date(parse(d)).getUTCDay(); // 0 = domingo
  return addDays(d, -((weekday + 6) % 7));
}

function monthStart(d: string, offset = 0): string {
  const x = new Date(parse(d));
  return iso(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + offset, 1));
}

/** Rango [from, to] de un periodo, con `today` = día de negocio actual. */
export function periodRange(period: Exclude<Period, 'custom'>, today: string) {
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'thisWeek':
      return { from: monday(today), to: today };
    case 'lastWeek': {
      const from = addDays(monday(today), -7);
      return { from, to: addDays(from, 6) };
    }
    case 'thisMonth':
      return { from: monthStart(today), to: today };
    case 'lastMonth':
      return { from: monthStart(today, -1), to: addDays(monthStart(today), -1) };
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'last90':
      return { from: addDays(today, -89), to: today };
    case 'thisYear':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'all':
      return { from: BEGINNING, to: today };
  }
}
