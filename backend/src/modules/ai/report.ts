// Del reporte que propone el modelo (presentar_reporte) a los bloques que ve el usuario (Docs/10
// §3.2). Los KPIs, gráficas y tablas solo llevan filas de consultas que corrieron en esta pregunta
// (por su id q1, q2…): el modelo nunca escribe números en un bloque. La forma de los bloques (sin
// texto del modelo) se guarda en ai_queries para repetir la consulta con datos de hoy.
import type { AiBlock, ChartKind, ValueFormat } from '@mise/shared/contracts/ai';
import type { QueryResult, Row } from './runner.js';

const FORMATS: Record<string, ValueFormat> = {
  moneda: 'money',
  numero: 'number',
  porcentaje: 'percent',
  texto: 'text',
  fecha: 'date',
};
const CHARTS: Record<string, ChartKind> = {
  barras: 'bar',
  barras_horizontales: 'hbar',
  lineas: 'line',
  pastel: 'pie',
};
const MAX_CHART_ROWS = 60;
const MAX_TABLE_ROWS = 200;

const MONEY_KEY =
  /(total|monto|amount|precio|price|costo|cost|venta|sales|propina|tip|descuento|discount|subtotal|ticket|efectivo|ingreso|expected|counted|difference|float)/i;
const PCT_KEY = /(pct|porcentaje|percent|margen|margin|participacion|variacion|crecimiento|tasa)/i;

function inferFormat(key: string, sample: unknown): ValueFormat {
  if (typeof sample === 'number') {
    if (PCT_KEY.test(key)) return 'percent';
    if (MONEY_KEY.test(key)) return 'money';
    return 'number';
  }
  if (typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample)) return 'date';
  return 'text';
}

function humanize(key: string): string {
  const s = key.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined;
const asFormat = (v: unknown, fallback: ValueFormat): ValueFormat =>
  (typeof v === 'string' ? FORMATS[v] : undefined) ?? fallback;
const firstValue = (res: QueryResult, key: string) => res.rows.find((r) => r[key] != null)?.[key];

/** Forma de un bloque que se guarda (sin textos del modelo con cifras: nada de notas ni resumen). */
export type BlockSpec = Record<string, unknown>;

export interface ResolvedReport {
  title: string;
  summary: string;
  blocks: AiBlock[];
  suggestions: string[];
  /** Bloques válidos tal como los propuso el modelo, para guardar y repetir */
  spec: BlockSpec[];
}

function resolveBlock(
  b: Record<string, unknown>,
  results: Map<string, QueryResult>,
  withNotes: boolean,
): AiBlock | null {
  const res = typeof b['consulta'] === 'string' ? results.get(b['consulta']) : undefined;
  switch (b['tipo']) {
    case 'kpis': {
      const raw = Array.isArray(b['items']) ? (b['items'] as Record<string, unknown>[]) : [];
      const items = raw.flatMap((it) => {
        const label = str(it['etiqueta']);
        const q = typeof it['consulta'] === 'string' ? results.get(it['consulta']) : undefined;
        const field = typeof it['campo'] === 'string' ? it['campo'] : undefined;
        if (!label || !q || !field || !q.columns.includes(field)) return [];
        const index = typeof it['fila'] === 'number' ? Math.max(0, Math.floor(it['fila'])) : 0;
        const value = q.rows[index]?.[field] ?? null;
        const note = withNotes ? str(it['nota']) : undefined;
        return [
          {
            label,
            value,
            format: asFormat(it['formato'], inferFormat(field, value)),
            ...(note ? { note } : {}),
          },
        ];
      });
      return items.length ? { type: 'kpis', items } : null;
    }
    case 'grafica': {
      if (!res || res.rows.length === 0) return null;
      const x =
        typeof b['eje_x'] === 'string' && res.columns.includes(b['eje_x'])
          ? b['eje_x']
          : res.columns[0]!;
      const asked = (Array.isArray(b['series']) ? (b['series'] as unknown[]) : []).filter(
        (k): k is string => typeof k === 'string' && res.columns.includes(k) && k !== x,
      );
      const keys = asked.length
        ? asked
        : res.columns.filter((c) => c !== x && typeof firstValue(res, c) === 'number').slice(0, 1);
      if (!keys.length) return null;
      const labels =
        b['etiquetas_series'] && typeof b['etiquetas_series'] === 'object'
          ? (b['etiquetas_series'] as Record<string, unknown>)
          : {};
      const title = str(b['titulo']);
      return {
        type: 'chart',
        ...(title ? { title } : {}),
        chart: (typeof b['grafica'] === 'string' ? CHARTS[b['grafica']] : undefined) ?? 'bar',
        x,
        series: keys.map((k) => ({ key: k, label: str(labels[k]) ?? humanize(k) })),
        format: asFormat(b['formato'], inferFormat(keys[0]!, firstValue(res, keys[0]!))),
        rows: res.rows.slice(0, MAX_CHART_ROWS).map((r) => pick(r, [x, ...keys])),
      };
    }
    case 'tabla': {
      if (!res) return null;
      const asked = Array.isArray(b['columnas'])
        ? (b['columnas'] as Record<string, unknown>[])
        : [];
      let columns = asked
        .filter((c) => typeof c['campo'] === 'string' && res.columns.includes(c['campo']))
        .map((c) => {
          const key = c['campo'] as string;
          return {
            key,
            label: str(c['etiqueta']) ?? humanize(key),
            format: asFormat(c['formato'], inferFormat(key, firstValue(res, key))),
          };
        });
      if (!columns.length)
        columns = res.columns.map((key) => ({
          key,
          label: humanize(key),
          format: inferFormat(key, firstValue(res, key)),
        }));
      const title = str(b['titulo']);
      return {
        type: 'table',
        ...(title ? { title } : {}),
        columns,
        rows: res.rows.slice(0, MAX_TABLE_ROWS).map((r) =>
          pick(
            r,
            columns.map((c) => c.key),
          ),
        ),
        totalRows: res.rowCount,
      };
    }
    case 'nota': {
      const text = withNotes ? str(b['texto']) : undefined;
      if (!text) return null;
      const tone =
        b['estilo'] === 'alerta' ? 'warning' : b['estilo'] === 'exito' ? 'success' : 'info';
      return { type: 'note', text, tone };
    }
    default:
      return null;
  }
}

function pick(row: Row, keys: string[]): Row {
  return Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));
}

/** Solo lo que hace falta para volver a armar el bloque (sin notas ni textos con cifras). */
function toSpec(b: Record<string, unknown>): BlockSpec | null {
  if (b['tipo'] === 'nota') return null;
  const keep = [
    'tipo',
    'titulo',
    'consulta',
    'grafica',
    'eje_x',
    'series',
    'etiquetas_series',
    'formato',
    'columnas',
  ];
  const spec: BlockSpec = Object.fromEntries(Object.entries(b).filter(([k]) => keep.includes(k)));
  if (b['tipo'] === 'kpis' && Array.isArray(b['items']))
    spec['items'] = (b['items'] as Record<string, unknown>[]).map((it) => ({
      etiqueta: it['etiqueta'],
      consulta: it['consulta'],
      campo: it['campo'],
      fila: it['fila'],
      formato: it['formato'],
    }));
  return spec;
}

/** Reporte del modelo → bloques reales. */
export function resolveReport(
  input: Record<string, unknown>,
  results: Map<string, QueryResult>,
): ResolvedReport {
  const raw = Array.isArray(input['bloques']) ? (input['bloques'] as unknown[]) : [];
  const blocks: AiBlock[] = [];
  const spec: BlockSpec[] = [];
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    const block = resolveBlock(b as Record<string, unknown>, results, true);
    if (!block) continue;
    blocks.push(block);
    const s = toSpec(b as Record<string, unknown>);
    if (s) spec.push(s);
  }
  return {
    title: str(input['titulo']) ?? 'Análisis',
    summary: typeof input['resumen'] === 'string' ? input['resumen'].trim().slice(0, 6000) : '',
    blocks,
    suggestions: (Array.isArray(input['sugerencias']) ? (input['sugerencias'] as unknown[]) : [])
      .map(str)
      .filter((s): s is string => s !== undefined)
      .slice(0, 3),
    spec,
  };
}

/** Bloques guardados + resultados de hoy (repetir una consulta reciente). */
export function rebuildBlocks(spec: BlockSpec[], results: Map<string, QueryResult>): AiBlock[] {
  return spec.flatMap((b) => {
    const block = resolveBlock(b, results, false);
    return block ? [block] : [];
  });
}
