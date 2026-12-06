// Cómo se ve cada celda de un reporte según el tipo de su columna (Docs/12 §4: redondeo solo al
// presentar; base 0 → "—").
import type { ColumnType, ReportRow } from '@mise/shared/contracts/reports';
import { formatDateTime, formatMoney, type Regional } from '../../../core/format/index.js';

export const EMPTY = '—';

/** Segundos → "m:ss" */
export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatCell(type: ColumnType, value: ReportRow[string], regional: Regional): string {
  if (value === null || value === '') return EMPTY;
  const number = (max: number) =>
    new Intl.NumberFormat(regional.locale, { maximumFractionDigits: max }).format(Number(value));
  switch (type) {
    case 'money':
      return formatMoney(String(value), regional);
    case 'percent':
      return `${new Intl.NumberFormat(regional.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(value))} %`;
    case 'integer':
      return number(0);
    case 'number':
      return number(3);
    case 'duration':
      return formatDuration(Number(value));
    case 'boolean':
      return value ? 'Sí' : 'No';
    case 'datetime':
      return formatDateTime(String(value), regional);
    case 'date':
      return new Intl.DateTimeFormat(regional.locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${String(value)}T00:00:00Z`));
    case 'text':
      return String(value);
  }
}

/** Columnas que se alinean a la derecha (cifras tabulares). */
export const isNumeric = (type: ColumnType) =>
  ['money', 'percent', 'integer', 'number', 'duration'].includes(type);
