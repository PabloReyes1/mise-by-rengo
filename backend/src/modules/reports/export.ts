// Exportación de reportes (Docs/12 §1, RF-172): CSV UTF-8 con BOM y separador configurable, y
// Excel .xlsx con los montos como número con formato de moneda y las fechas en la zona local.
// PDF: F2.
import type { ReportResult, ReportRow } from '@mise/shared/contracts/reports';
import ExcelJS from 'exceljs';

export interface ExportContext {
  /** Ej. "Q" */
  currencySymbol: string;
  timeZone: string;
  /** Filtros aplicados, para el encabezado */
  filters: string;
  generatedBy: string;
}

/** Fecha y hora local "2026-11-30 14:05" (sin depender del idioma del servidor). */
function localDateTime(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

const duration = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Texto de una celda para CSV (los montos sin símbolo, con punto decimal). */
function text(type: string, v: ReportRow[string], timeZone: string): string {
  if (v === null) return '';
  if (type === 'datetime') return localDateTime(String(v), timeZone);
  if (type === 'duration') return duration(Number(v));
  if (type === 'boolean') return v ? 'Sí' : 'No';
  return String(v);
}

export function toCsv(report: ReportResult, ctx: ExportContext, separator = ','): Buffer {
  const sep = separator === 'tab' ? '\t' : separator;
  const quote = (s: string) =>
    s.includes(sep) || s.includes('"') || s.includes('\n') ? `"${s.replaceAll('"', '""')}"` : s;
  const line = (cells: string[]) => cells.map(quote).join(sep);
  const rows = [...report.rows, ...(report.totals ? [report.totals] : [])];
  const body = [
    line(report.columns.map((c) => c.label)),
    ...rows.map((r) =>
      line(report.columns.map((c) => text(c.type, r[c.key] ?? null, ctx.timeZone))),
    ),
  ].join('\r\n');
  // BOM para que Excel abra los acentos bien
  return Buffer.from(`${String.fromCharCode(0xfeff)}${body}\r\n`, 'utf8');
}

export async function toXlsx(report: ReportResult, ctx: ExportContext): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = ctx.generatedBy;
  const sheet = book.addWorksheet(report.code);
  const money = `"${ctx.currencySymbol}" #,##0.00`;

  sheet.addRow([`${report.code} ${report.title}`]).font = { bold: true, size: 14 };
  sheet.addRow([ctx.filters]);
  sheet.addRow([
    `Generado el ${localDateTime(report.generatedAt, ctx.timeZone)} por ${ctx.generatedBy}`,
  ]);
  sheet.addRow([]);
  const header = sheet.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true };

  const value = (type: string, v: ReportRow[string]) => {
    if (v === null) return null;
    switch (type) {
      case 'money':
      case 'number':
        return Number(v);
      case 'integer':
      case 'percent':
        return Number(v);
      case 'duration':
        return duration(Number(v));
      case 'boolean':
        return v ? 'Sí' : 'No';
      case 'datetime':
        return localDateTime(String(v), ctx.timeZone);
      default:
        return v;
    }
  };
  const add = (r: ReportRow) =>
    sheet.addRow(report.columns.map((c) => value(c.type, r[c.key] ?? null)));
  report.rows.forEach(add);
  if (report.totals) add(report.totals).font = { bold: true };

  report.columns.forEach((c, i) => {
    const column = sheet.getColumn(i + 1);
    if (c.type === 'money') column.numFmt = money;
    if (c.type === 'percent') column.numFmt = '0.0"%"';
    column.width = Math.max(12, Math.min(40, c.label.length + 4));
  });
  for (const note of report.notes) sheet.addRow([note]).font = { italic: true };

  return Buffer.from(await book.xlsx.writeBuffer());
}
