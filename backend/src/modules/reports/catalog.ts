// Catálogo de reportes del MVP (Docs/12 §3, Docs/15: RPT-001 a 008, 010 a 012, 020, 030 a 033,
// 040 a 044 y 050 a 052). Cada reporte declara sus filtros (RF-171), sus columnas y su consulta
// sobre el esquema semantic. RPT-060 a 062 son del modo sin internet (#23).
// Dueño: Deniscito (H4 #24).
import type { ReportColumn, ReportInfo, ReportRow } from '@mise/shared/contracts/reports';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { toApiId, toDbId } from '../../core/ids.js';
import { listCostedProducts } from '../recipes/index.js';
import { theoreticalUsage } from './consumption.js';
import {
  andEq,
  change,
  dbId,
  empty,
  inPeriod,
  ordersCte,
  pct,
  raw,
  shape,
  sql,
  totalsRow,
  type DecimalInput,
  type Filters,
} from './query.js';

export interface ReportOutput {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: ReportRow | null;
  notes: string[];
}

export interface ReportDef extends ReportInfo {
  run(db: PrismaClient, f: Filters): Promise<ReportOutput>;
  /** Se oculta del catálogo si no aplica al restaurante (ej. sin propinas, sin recetas) */
  available?(ctx: Availability): boolean;
}

export interface Availability {
  tipsEnabled: boolean;
  recipesOn: boolean;
}

type Row = Record<string, unknown>;
const q = (db: PrismaClient, s: Prisma.Sql) => db.$queryRaw<Row[]>(s);
const col = (key: string, label: string, type: ReportColumn['type']): ReportColumn => ({
  key,
  label,
  type,
});
/** Las consultas de detalle se cortan aquí; el reporte lo avisa (los rangos largos son F2) */
const MAX_ROWS = 5000;
const cut = (rows: unknown[]) =>
  rows.length >= MAX_ROWS ? [`Se muestran las primeras ${MAX_ROWS} filas: acota el periodo.`] : [];

const bills = (f: Filters, extra = empty) =>
  sql`bills_p AS (SELECT * FROM semantic.bills_paid WHERE ${inPeriod(f)} ${extra})`;

/** Ventas netas, órdenes, comensales y lo demás de un rango (dashboard, RPT-010). */
export async function summary(db: PrismaClient, f: Filters) {
  const [r] = await q(
    db,
    sql`WITH ${ordersCte(f)}, ${bills(f)}
      SELECT
        (SELECT COALESCE(SUM(net_sales), 0) FROM bills_p) AS net,
        (SELECT COALESCE(SUM(subtotal), 0) FROM bills_p)  AS gross,
        (SELECT COALESCE(SUM(discount), 0) FROM bills_p)  AS discount,
        (SELECT COALESCE(SUM(tip), 0) FROM bills_p)       AS tips,
        (SELECT COUNT(*) FROM orders_p)                   AS orders,
        (SELECT COALESCE(SUM(guests), 0) FROM orders_p)   AS guests`,
  );
  const net = new Prisma.Decimal(r!['net'] as DecimalInput);
  const orders = Number(r!['orders']);
  return {
    net,
    gross: new Prisma.Decimal(r!['gross'] as DecimalInput),
    discount: new Prisma.Decimal(r!['discount'] as DecimalInput),
    tips: new Prisma.Decimal(r!['tips'] as DecimalInput),
    orders,
    guests: Number(r!['guests']),
    avgTicket: orders > 0 ? net.div(orders) : new Prisma.Decimal(0),
  };
}

/** El periodo anterior de la misma duración, justo antes de `from`. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const day = 86_400_000;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  const len = Math.round((b - a) / day) + 1;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { from: iso(a - len * day), to: iso(a - day) };
}

const MOVEMENT_LABEL = raw(
  `CASE m.type WHEN 'DEPOSITO' THEN 'Depósito' WHEN 'RETIRO' THEN 'Retiro' WHEN 'REVERSO_REAPERTURA' THEN 'Reverso por reapertura' ELSE m.type END`,
);

export const REPORTS: ReportDef[] = [
  // ── Ventas ────────────────────────────────────────────────────────────────
  {
    code: 'RPT-001',
    title: 'Ventas por periodo',
    group: 'VENTAS',
    description:
      'Órdenes, comensales, venta bruta, descuentos, ventas netas y propinas por día, semana, mes o año.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'groupBy', 'orderType'],
    async run(db, f) {
      const grp = raw(`'${f.groupBy ?? 'day'}'`);
      const type = andEq('order_type_code', f.orderType);
      const columns = [
        col('period', 'Periodo', 'date'),
        col('orders', 'Órdenes', 'integer'),
        col('guests', 'Comensales', 'integer'),
        col('gross', 'Venta bruta', 'money'),
        col('discount', 'Descuentos', 'money'),
        col('net', 'Ventas netas', 'money'),
        col('tips', 'Propinas', 'money'),
        col('avgTicket', 'Ticket promedio', 'money'),
      ];
      const data = await q(
        db,
        sql`WITH ${ordersCte(f, type)}, ${bills(f, type)},
          m AS (SELECT date_trunc(${grp}, business_date)::date AS period, SUM(subtotal) AS gross,
                       SUM(discount) AS discount, SUM(net_sales) AS net, SUM(tip) AS tips
                FROM bills_p GROUP BY 1),
          o AS (SELECT date_trunc(${grp}, business_date)::date AS period, COUNT(*) AS orders,
                       SUM(guests) AS guests
                FROM orders_p GROUP BY 1)
          SELECT m.period, COALESCE(o.orders, 0) AS orders, COALESCE(o.guests, 0) AS guests,
                 m.gross, m.discount, m.net, m.tips,
                 CASE WHEN o.orders > 0 THEN m.net / o.orders END AS "avgTicket"
          FROM m LEFT JOIN o USING (period) ORDER BY m.period`,
      );
      const rows = shape(columns, data);
      const totals = totalsRow(columns, rows, [
        'orders',
        'guests',
        'gross',
        'discount',
        'net',
        'tips',
      ]);
      const orders = Number(totals['orders']);
      totals['avgTicket'] =
        orders > 0 ? new Prisma.Decimal(String(totals['net'])).div(orders).toFixed(2) : null;
      return { columns, rows, totals, notes: [] };
    },
  },
  {
    code: 'RPT-002',
    title: 'Ventas por producto',
    group: 'VENTAS',
    description: 'Unidades, venta bruta, descuento prorrateado y ventas netas de cada producto.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'category', 'orderType'],
    async run(db, f) {
      const columns = [
        col('product', 'Producto', 'text'),
        col('category', 'Categoría', 'text'),
        col('units', 'Unidades', 'number'),
        col('gross', 'Venta bruta', 'money'),
        col('discount', 'Descuento', 'money'),
        col('net', 'Ventas netas', 'money'),
        col('share', '% del total', 'percent'),
      ];
      const data = await q(
        db,
        sql`SELECT MAX(product) AS product, MAX(category) AS category, SUM(quantity) AS units,
                   SUM(gross_amount) AS gross, SUM(discount) AS discount, SUM(net_amount) AS net,
                   SUM(net_amount) * 100 / NULLIF(SUM(SUM(net_amount)) OVER (), 0) AS share
            FROM semantic.sales_items
            WHERE ${inPeriod(f)} ${andEq('category_id', dbId(f.categoryId), '::uuid')}
                  ${andEq('order_type_code', f.orderType)}
            GROUP BY product_id ORDER BY net DESC`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['units', 'gross', 'discount', 'net'], {
          share: rows.length ? 100 : null,
        }),
        notes: [],
      };
    },
  },
  {
    code: 'RPT-003',
    title: 'Ventas por categoría',
    group: 'VENTAS',
    description: 'Unidades y ventas netas por categoría del menú.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('category', 'Categoría', 'text'),
        col('units', 'Unidades', 'number'),
        col('net', 'Ventas netas', 'money'),
        col('share', '% del total', 'percent'),
      ];
      const data = await q(
        db,
        sql`SELECT COALESCE(MAX(category), 'Sin categoría') AS category, SUM(quantity) AS units,
                   SUM(net_amount) AS net,
                   SUM(net_amount) * 100 / NULLIF(SUM(SUM(net_amount)) OVER (), 0) AS share
            FROM semantic.sales_items WHERE ${inPeriod(f)}
            GROUP BY category_id ORDER BY net DESC`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['units', 'net'], { share: rows.length ? 100 : null }),
        notes: [],
      };
    },
  },
  {
    code: 'RPT-004',
    title: 'Ventas por método de pago',
    group: 'VENTAS',
    description: 'Cuántos pagos y cuánto entró por cada método.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'register'],
    async run(db, f) {
      const register = f.registerId
        ? sql`AND shift_id IN (SELECT id FROM shifts WHERE cash_register_id = ${toDbId(f.registerId)}::uuid)`
        : empty;
      const columns = [
        col('method', 'Método', 'text'),
        col('payments', 'Pagos', 'integer'),
        col('amount', 'Monto', 'money'),
        col('share', '%', 'percent'),
      ];
      const data = await q(
        db,
        sql`SELECT MAX(method) AS method, COUNT(*) AS payments, SUM(amount) AS amount,
                   SUM(amount) * 100 / NULLIF(SUM(SUM(amount)) OVER (), 0) AS share
            FROM semantic.payments WHERE ${inPeriod(f)} ${register}
            GROUP BY method_id ORDER BY amount DESC`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['payments', 'amount'], {
          share: rows.length ? 100 : null,
        }),
        notes: [],
      };
    },
  },
  {
    code: 'RPT-005',
    title: 'Ventas por mesero',
    group: 'VENTAS',
    description:
      'Órdenes, comensales, ventas netas, ticket promedio, propinas, descuentos y cancelaciones de cada mesero.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('waiter', 'Mesero', 'text'),
        col('orders', 'Órdenes', 'integer'),
        col('guests', 'Comensales', 'integer'),
        col('net', 'Ventas netas', 'money'),
        col('avgTicket', 'Ticket promedio', 'money'),
        col('tips', 'Propinas', 'money'),
        col('discount', 'Descuentos', 'money'),
        col('cancellations', 'Cancelaciones', 'integer'),
      ];
      const data = await q(
        db,
        sql`WITH ${ordersCte(f)}, ${bills(f)},
          w AS (SELECT waiter_id, MAX(waiter) AS waiter, SUM(net_sales) AS net, SUM(tip) AS tips,
                       SUM(discount) AS discount FROM bills_p GROUP BY waiter_id),
          o AS (SELECT waiter_id, COUNT(*) AS orders, SUM(guests) AS guests FROM orders_p GROUP BY waiter_id),
          c AS (SELECT waiter_id, COUNT(*) AS n FROM semantic.cancellations WHERE ${inPeriod(f)} GROUP BY waiter_id)
          SELECT w.waiter, COALESCE(o.orders, 0) AS orders, COALESCE(o.guests, 0) AS guests, w.net,
                 CASE WHEN o.orders > 0 THEN w.net / o.orders END AS "avgTicket", w.tips, w.discount,
                 COALESCE(c.n, 0) AS cancellations
          FROM w LEFT JOIN o USING (waiter_id) LEFT JOIN c USING (waiter_id)
          ORDER BY w.net DESC`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, [
          'orders',
          'guests',
          'net',
          'tips',
          'discount',
          'cancellations',
        ]),
        notes: [],
      };
    },
  },
  {
    code: 'RPT-006',
    title: 'Ventas por turno de operación',
    group: 'VENTAS',
    description: 'Órdenes y ventas netas por turno (Almuerzo, Cena…), según la hora del cobro.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('period', 'Turno', 'text'),
        col('orders', 'Órdenes', 'integer'),
        col('net', 'Ventas netas', 'money'),
        col('avgTicket', 'Ticket promedio', 'money'),
      ];
      const data = await q(
        db,
        sql`WITH ${bills(f)}
          SELECT COALESCE(sp.name, 'Fuera de turno') AS period,
                 COUNT(DISTINCT b.occupancy_id) AS orders, SUM(b.net_sales) AS net,
                 SUM(b.net_sales) / NULLIF(COUNT(DISTINCT b.occupancy_id), 0) AS "avgTicket"
          FROM bills_p b
          LEFT JOIN LATERAL (
            SELECT s.name FROM service_periods s
            WHERE s.branch_id = b.branch_id AND s.weekday = EXTRACT(DOW FROM b.paid_local)
              AND b.paid_local::time >= s.start_time::time AND b.paid_local::time < s.end_time::time
            LIMIT 1) sp ON true
          GROUP BY 1 ORDER BY net DESC`,
      );
      const rows = shape(columns, data);
      const periods = await db.servicePeriod.count({ where: { branchId: { in: f.branches } } });
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['orders', 'net']),
        notes:
          periods === 0
            ? ['La sucursal no tiene turnos de operación: todo queda "Fuera de turno".']
            : [],
      };
    },
  },
  {
    code: 'RPT-007',
    title: 'Ventas por tipo de orden',
    group: 'VENTAS',
    description: 'Mesa y para llevar: órdenes, ventas netas y ticket promedio.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('orderType', 'Tipo de orden', 'text'),
        col('orders', 'Órdenes', 'integer'),
        col('net', 'Ventas netas', 'money'),
        col('avgTicket', 'Ticket promedio', 'money'),
      ];
      const data = await q(
        db,
        sql`WITH ${ordersCte(f)}, ${bills(f)},
          m AS (SELECT order_type_code, MAX(order_type) AS order_type, SUM(net_sales) AS net FROM bills_p GROUP BY 1),
          o AS (SELECT order_type_code, COUNT(*) AS orders FROM orders_p GROUP BY 1)
          SELECT m.order_type AS "orderType", COALESCE(o.orders, 0) AS orders, m.net,
                 CASE WHEN o.orders > 0 THEN m.net / o.orders END AS "avgTicket"
          FROM m LEFT JOIN o USING (order_type_code) ORDER BY m.net DESC`,
      );
      const rows = shape(columns, data);
      return { columns, rows, totals: totalsRow(columns, rows, ['orders', 'net']), notes: [] };
    },
  },
  {
    code: 'RPT-008',
    title: 'Ventas por hora',
    group: 'VENTAS',
    description: 'Órdenes y ventas netas por hora del cobro (hora local).',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('hour', 'Hora', 'text'),
        col('orders', 'Órdenes', 'integer'),
        col('net', 'Ventas netas', 'money'),
      ];
      const data = await q(
        db,
        sql`WITH ${bills(f)}
          SELECT lpad(h::text, 2, '0') || ':00' AS hour, COUNT(DISTINCT b.occupancy_id) AS orders,
                 COALESCE(SUM(b.net_sales), 0) AS net
          FROM generate_series(0, 23) h
          LEFT JOIN bills_p b ON EXTRACT(HOUR FROM b.paid_local) = h
          GROUP BY h ORDER BY h`,
      );
      const rows = shape(columns, data);
      return { columns, rows, totals: totalsRow(columns, rows, ['net']), notes: [] };
    },
  },
  {
    code: 'RPT-010',
    title: 'Comparativo de periodos',
    group: 'VENTAS',
    description:
      'Ventas netas, órdenes, ticket, comensales, propinas y descuentos de dos periodos.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'compare'],
    async run(db, f) {
      const b =
        f.compareFrom && f.compareTo
          ? { from: f.compareFrom, to: f.compareTo }
          : previousRange(f.from, f.to);
      const [cur, prev] = await Promise.all([summary(db, f), summary(db, { ...f, ...b })]);
      const columns = [
        col('metric', 'Métrica', 'text'),
        col('current', `${f.from} a ${f.to}`, 'number'),
        col('previous', `${b.from} a ${b.to}`, 'number'),
        col('diff', 'Variación', 'number'),
        col('change', 'Variación %', 'percent'),
      ];
      const line = (metric: string, a: Prisma.Decimal | number, p: Prisma.Decimal | number) => {
        const x = new Prisma.Decimal(a);
        const y = new Prisma.Decimal(p);
        const money = typeof a !== 'number';
        const fmt = (d: Prisma.Decimal) => (money ? d.toFixed(2) : d.toString());
        return {
          metric,
          current: fmt(x),
          previous: fmt(y),
          diff: fmt(x.minus(y)),
          change: change(x, y),
        };
      };
      const rows = [
        line('Ventas netas', cur.net, prev.net),
        line('Órdenes', cur.orders, prev.orders),
        line('Ticket promedio', cur.avgTicket, prev.avgTicket),
        line('Comensales', cur.guests, prev.guests),
        line('Propinas', cur.tips, prev.tips),
        line('Descuentos', cur.discount, prev.discount),
      ];
      return { columns, rows, totals: null, notes: [] };
    },
  },
  {
    code: 'RPT-011',
    title: 'Histórico mensual',
    group: 'VENTAS',
    description:
      'Ventas netas, órdenes y ticket de cada mes, contra el mes anterior y el mismo mes del año anterior.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('month', 'Mes', 'text'),
        col('net', 'Ventas netas', 'money'),
        col('orders', 'Órdenes', 'integer'),
        col('avgTicket', 'Ticket promedio', 'money'),
        col('vsPrevious', 'vs. mes anterior', 'percent'),
        col('vsLastYear', 'vs. mismo mes del año anterior', 'percent'),
      ];
      // Un año más atrás para poder comparar
      const from = `${Number(f.from.slice(0, 4)) - 1}${f.from.slice(4, 7)}-01`;
      const wide = { ...f, from };
      const data = await q(
        db,
        sql`WITH ${ordersCte(wide)}, ${bills(wide)},
          m AS (SELECT to_char(business_date, 'YYYY-MM') AS month, SUM(net_sales) AS net FROM bills_p GROUP BY 1),
          o AS (SELECT to_char(business_date, 'YYYY-MM') AS month, COUNT(*) AS orders FROM orders_p GROUP BY 1)
          SELECT m.month, m.net, COALESCE(o.orders, 0) AS orders FROM m LEFT JOIN o USING (month)`,
      );
      const byMonth = new Map(data.map((r) => [String(r['month']), r]));
      const shift = (month: string, n: number) => {
        const d = new Date(`${month}-01T00:00:00Z`);
        d.setUTCMonth(d.getUTCMonth() + n);
        return d.toISOString().slice(0, 7);
      };
      const rows: ReportRow[] = [];
      for (let m = f.from.slice(0, 7); m <= f.to.slice(0, 7); m = shift(m, 1)) {
        const r = byMonth.get(m);
        if (!r) continue;
        const net = r['net'];
        const orders = Number(r['orders']);
        rows.push({
          month: m,
          net: new Prisma.Decimal(net as DecimalInput).toFixed(2),
          orders,
          avgTicket:
            orders > 0 ? new Prisma.Decimal(net as DecimalInput).div(orders).toFixed(2) : null,
          vsPrevious: change(net, byMonth.get(shift(m, -1))?.['net'] ?? 0),
          vsLastYear: change(net, byMonth.get(shift(m, -12))?.['net'] ?? 0),
        });
      }
      return { columns, rows, totals: totalsRow(columns, rows, ['net', 'orders']), notes: [] };
    },
  },
  {
    code: 'RPT-012',
    title: 'Detalle de cuentas',
    group: 'VENTAS',
    description:
      'Cada cuenta con su folio, mesa, mesero, cajero, total, propina, métodos y estado.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'status', 'waiter'],
    async run(db, f) {
      const columns = [
        col('folio', 'Folio', 'text'),
        col('at', 'Fecha', 'datetime'),
        col('place', 'Mesa / para llevar', 'text'),
        col('waiter', 'Mesero', 'text'),
        col('cashier', 'Cajero', 'text'),
        col('total', 'Total', 'money'),
        col('tip', 'Propina', 'money'),
        col('methods', 'Métodos', 'text'),
        col('status', 'Estado', 'text'),
        col('nit', 'NIT', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT b.folio, COALESCE(b.paid_at, o.opened_at) AS at,
                   CASE WHEN t.name IS NOT NULL THEN 'Mesa ' || t.name ELSE ot.name END AS place,
                   w.full_name AS waiter, c.full_name AS cashier, b.total, b.tip_amount AS tip,
                   (SELECT string_agg(DISTINCT pm.name, ', ') FROM payments p
                      JOIN payment_methods pm ON pm.id = p.method_id
                    WHERE p.bill_id = b.id AND p.status = 'APLICADO') AS methods,
                   b.status, COALESCE(NULLIF(b.customer_nit, ''), 'CF') AS nit
            FROM bills b
            JOIN occupancies o       ON o.id = b.occupancy_id
            JOIN order_types ot      ON ot.id = o.order_type_id
            LEFT JOIN dining_tables t ON t.id = o.table_id
            LEFT JOIN users w        ON w.id = o.waiter_id
            LEFT JOIN users c        ON c.id = b.paid_by
            WHERE o.branch_id = ANY(${f.branches}::uuid[])
              AND CASE WHEN b.paid_at IS NOT NULL THEN semantic.business_date(b.paid_at, o.branch_id)
                       ELSE o.business_date END BETWEEN ${f.from}::date AND ${f.to}::date
              ${andEq('b.status', f.status)} ${andEq('o.waiter_id', dbId(f.waiterId), '::uuid')}
            ORDER BY at DESC LIMIT ${MAX_ROWS}`,
      );
      const rows = shape(columns, data);
      const paid = rows.filter((r) => r['status'] === 'PAGADA');
      return {
        columns,
        rows,
        totals: totalsRow(columns, paid, ['total', 'tip'], {
          folio: `Total pagado (${paid.length})`,
        }),
        notes: cut(data),
      };
    },
  },

  // ── Cocina y servicio ─────────────────────────────────────────────────────
  {
    code: 'RPT-020',
    title: 'Tiempos de cocina',
    group: 'COCINA',
    description:
      'Pedidos y tiempos de espera, preparación y entrega (promedio y percentil 90) por día.',
    financial: false,
    audit: false,
    filters: ['period', 'branch', 'waiter'],
    async run(db, f) {
      const columns = [
        col('period', 'Día', 'text'),
        col('orders', 'Pedidos', 'integer'),
        col('waitAvg', 'Espera prom.', 'duration'),
        col('waitP90', 'Espera p90', 'duration'),
        col('prepAvg', 'Preparación prom.', 'duration'),
        col('prepP90', 'Preparación p90', 'duration'),
        col('deliveryAvg', 'Entrega prom.', 'duration'),
        col('deliveryP90', 'Entrega p90', 'duration'),
      ];
      const select = sql`COUNT(*) AS orders, AVG(wait_s) AS "waitAvg",
          percentile_cont(0.9) WITHIN GROUP (ORDER BY wait_s) AS "waitP90",
          AVG(prep_s) AS "prepAvg", percentile_cont(0.9) WITHIN GROUP (ORDER BY prep_s) AS "prepP90",
          AVG(delivery_s) AS "deliveryAvg",
          percentile_cont(0.9) WITHIN GROUP (ORDER BY delivery_s) AS "deliveryP90"`;
      const where = sql`${inPeriod(f)} ${andEq('waiter_id', dbId(f.waiterId), '::uuid')}`;
      const [data, all] = await Promise.all([
        q(
          db,
          sql`SELECT business_date::text AS period, ${select} FROM semantic.kitchen_times WHERE ${where} GROUP BY 1 ORDER BY 1`,
        ),
        q(
          db,
          sql`SELECT 'Todo el periodo' AS period, ${select} FROM semantic.kitchen_times WHERE ${where}`,
        ),
      ]);
      const rows = shape(columns, data);
      return { columns, rows, totals: rows.length ? shape(columns, all)[0]! : null, notes: [] };
    },
  },

  // ── Caja 💰 ───────────────────────────────────────────────────────────────
  {
    code: 'RPT-030',
    title: 'Cortes de caja',
    group: 'CAJA',
    description:
      'Cada turno: fondo, cobros por método, depósitos, retiros, reaperturas, esperado, contado y diferencia.',
    financial: true,
    audit: false,
    filters: ['period', 'branch', 'register', 'user'],
    async run(db, f) {
      const shifts = await q(
        db,
        sql`SELECT * FROM semantic.shifts WHERE ${inPeriod(f)}
              ${andEq('register_id', dbId(f.registerId), '::uuid')}
              ${andEq('cashier_id', dbId(f.userId), '::uuid')}
            ORDER BY opened_at`,
      );
      const ids = shifts.map((s) => String(s['shift_id']));
      const [methods, pays, moves] = await Promise.all([
        db.paymentMethod.findMany({ orderBy: [{ sort: 'asc' }, { name: 'asc' }] }),
        ids.length
          ? q(
              db,
              sql`SELECT COALESCE(p.shift_id, b.shift_id) AS shift_id, p.method_id, SUM(p.amount) AS amount
                  FROM payments p JOIN bills b ON b.id = p.bill_id
                  WHERE p.status <> 'EN_CONFLICTO' AND COALESCE(p.shift_id, b.shift_id) = ANY(${ids}::uuid[])
                  GROUP BY 1, 2`,
            )
          : [],
        ids.length
          ? q(
              db,
              sql`SELECT shift_id, type, SUM(amount) AS amount FROM cash_movements
                  WHERE shift_id = ANY(${ids}::uuid[]) GROUP BY 1, 2`,
            )
          : [],
      ]);
      const used = methods.filter((m) => pays.some((p) => p['method_id'] === m.id));
      const columns = [
        col('openedAt', 'Apertura', 'datetime'),
        col('closedAt', 'Cierre', 'datetime'),
        col('register', 'Caja', 'text'),
        col('cashier', 'Cajero', 'text'),
        col('openingFloat', 'Fondo', 'money'),
        ...used.map((m, i) => col(`m${i}`, `Cobros ${m.name}`, 'money')),
        col('deposits', 'Depósitos', 'money'),
        col('withdrawals', 'Retiros', 'money'),
        col('reopens', 'Reversos por reapertura', 'money'),
        col('expected', 'Esperado', 'money'),
        col('provisionalExpected', 'Esperado provisional', 'money'),
        col('counted', 'Contado', 'money'),
        col('difference', 'Diferencia', 'money'),
        col('status', 'Estado', 'text'),
        col('comment', 'Comentario', 'text'),
      ];
      const STATUS: Record<string, string> = {
        ABIERTO: 'Abierto',
        EN_CORTE: 'En corte',
        CERRADO_PROVISIONAL: 'Cerrado sin conexión (provisional)',
        CERRADO: 'Cerrado',
      };
      const move = (id: string, type: string) =>
        moves.find((m) => m['shift_id'] === id && m['type'] === type)?.['amount'] ?? 0;
      const data = shifts.map((s) => {
        const id = String(s['shift_id']);
        const row: Row = {
          openedAt: s['opened_at'],
          closedAt: s['closed_at'],
          register: s['register'],
          cashier: s['cashier'],
          openingFloat: s['opening_float'],
          deposits: move(id, 'DEPOSITO'),
          withdrawals: move(id, 'RETIRO'),
          reopens: move(id, 'REVERSO_REAPERTURA'),
          expected: s['expected'],
          provisionalExpected: s['provisional_expected_cash'],
          counted: s['counted'],
          difference: s['difference'],
          status: STATUS[String(s['status'])] ?? s['status'],
          comment: s['comment'],
        };
        used.forEach((m, i) => {
          row[`m${i}`] =
            pays.find((p) => p['shift_id'] === id && p['method_id'] === m.id)?.['amount'] ?? 0;
        });
        return row;
      });
      const rows = shape(columns, data);
      const provisional = rows.filter((r) => r['provisionalExpected'] !== null).length;
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, [
          ...used.map((_, i) => `m${i}`),
          'deposits',
          'withdrawals',
          'reopens',
          'difference',
        ]),
        notes:
          provisional > 0
            ? [
                'Los cortes hechos sin conexión muestran el esperado provisional y el recalculado por el servidor.',
              ]
            : [],
      };
    },
  },
  {
    code: 'RPT-031',
    title: 'Movimientos de caja',
    group: 'CAJA',
    description:
      'Depósitos, retiros y reversos por reapertura con su motivo, quién lo hizo y quién autorizó.',
    financial: true,
    audit: false,
    filters: ['period', 'branch', 'register'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('register', 'Caja', 'text'),
        col('type', 'Tipo', 'text'),
        col('amount', 'Monto', 'money'),
        col('reason', 'Motivo', 'text'),
        col('note', 'Nota', 'text'),
        col('user', 'Usuario', 'text'),
        col('authorizedBy', 'Autorizó', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT m.created_at AS at, r.name AS register, ${MOVEMENT_LABEL} AS type, m.amount,
                   rs.name AS reason, m.note, u.full_name AS "user", a.full_name AS "authorizedBy"
            FROM cash_movements m
            JOIN shifts s         ON s.id = m.shift_id
            JOIN cash_registers r ON r.id = s.cash_register_id
            LEFT JOIN reasons rs  ON rs.id = m.reason_id
            LEFT JOIN users u     ON u.id = m.user_id
            LEFT JOIN users a     ON a.id = m.authorized_by
            WHERE r.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(m.created_at, r.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
              ${andEq('r.id', dbId(f.registerId), '::uuid')}
            ORDER BY m.created_at LIMIT ${MAX_ROWS}`,
      );
      return { columns, rows: shape(columns, data), totals: null, notes: cut(data) };
    },
  },
  {
    code: 'RPT-032',
    title: 'Diferencias de caja',
    group: 'CAJA',
    description:
      'Por cajero: turnos cerrados, suma de diferencias y cuántos con faltante o sobrante.',
    financial: true,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('cashier', 'Cajero', 'text'),
        col('shifts', 'Turnos', 'integer'),
        col('difference', 'Σ diferencias', 'money'),
        col('short', 'Con faltante', 'integer'),
        col('over', 'Con sobrante', 'integer'),
      ];
      const data = await q(
        db,
        sql`SELECT MAX(cashier) AS cashier, COUNT(*) AS shifts, COALESCE(SUM(difference), 0) AS difference,
                   COUNT(*) FILTER (WHERE difference < 0) AS short,
                   COUNT(*) FILTER (WHERE difference > 0) AS over
            FROM semantic.shifts
            WHERE ${inPeriod(f)} AND status IN ('CERRADO', 'CERRADO_PROVISIONAL')
            GROUP BY cashier_id ORDER BY difference`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['shifts', 'difference', 'short', 'over']),
        notes: [],
      };
    },
  },
  {
    code: 'RPT-033',
    title: 'Propinas',
    group: 'CAJA',
    description: 'Propinas por mesero y a quién le corresponden según el reparto configurado.',
    financial: true,
    audit: false,
    filters: ['period', 'branch'],
    available: (ctx) => ctx.tipsEnabled,
    async run(db, f) {
      const settings = await db.clientSettings.findFirst({ select: { tipDistribution: true } });
      const mode = settings?.tipDistribution ?? 'WAITER';
      const columns = [
        col('waiter', 'Mesero', 'text'),
        col('bills', 'Cuentas', 'integer'),
        col('tips', 'Propinas', 'money'),
        col('avgPct', 'Propina promedio %', 'percent'),
        col('share', 'Le corresponde', 'money'),
      ];
      const share =
        mode === 'POOL'
          ? raw('COALESCE(pool.share, 0)')
          : mode === 'HOUSE'
            ? raw('0')
            : raw('w.tips');
      const data = await q(
        db,
        sql`WITH ${bills(f)},
          w AS (SELECT waiter_id, MAX(waiter) AS waiter, COUNT(*) AS bills, SUM(tip) AS tips,
                       AVG(tip * 100 / NULLIF(total - tip, 0)) FILTER (WHERE tip > 0) AS "avgPct"
                FROM bills_p GROUP BY waiter_id),
          day AS (SELECT business_date, SUM(tip) AS tips, COUNT(DISTINCT waiter_id) AS n
                  FROM bills_p GROUP BY 1),
          pool AS (SELECT wd.waiter_id, SUM(day.tips / day.n) AS share
                   FROM (SELECT DISTINCT waiter_id, business_date FROM bills_p) wd
                   JOIN day USING (business_date) GROUP BY wd.waiter_id)
          SELECT w.waiter, w.bills, w.tips, w."avgPct", ${share} AS share
          FROM w LEFT JOIN pool USING (waiter_id) ORDER BY w.tips DESC`,
      );
      const rows = shape(columns, data);
      const NOTE: Record<string, string> = {
        WAITER: 'Cada propina le corresponde al mesero de la mesa.',
        POOL: 'Las propinas de cada día se reparten en partes iguales entre los meseros que trabajaron ese día.',
        HOUSE: 'Las propinas le corresponden al establecimiento.',
      };
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['bills', 'tips', 'share']),
        notes: [NOTE[mode] ?? ''],
      };
    },
  },

  // ── Control 🔒 ────────────────────────────────────────────────────────────
  {
    code: 'RPT-040',
    title: 'Cancelaciones de ítems',
    group: 'CONTROL',
    description:
      'Cada ítem cancelado con su motivo, quién lo pidió, quién autorizó y si ya estaba listo (merma).',
    financial: false,
    audit: true,
    filters: ['period', 'branch', 'user'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('folio', 'Folio', 'text'),
        col('product', 'Producto', 'text'),
        col('quantity', 'Cantidad', 'number'),
        col('amount', 'Monto', 'money'),
        col('reason', 'Motivo', 'text'),
        col('user', 'Solicitó', 'text'),
        col('authorizedBy', 'Autorizó', 'text'),
        col('afterReady', 'Después de listo (merma)', 'boolean'),
      ];
      const data = await q(
        db,
        sql`SELECT cancelled_at AS at, folio, product, quantity, amount, reason, user_name AS "user",
                   authorized_by AS "authorizedBy", after_ready AS "afterReady"
            FROM semantic.cancellations WHERE ${inPeriod(f)} ${andEq('user_id', dbId(f.userId), '::uuid')}
            ORDER BY cancelled_at LIMIT ${MAX_ROWS}`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['quantity', 'amount']),
        notes: cut(data),
      };
    },
  },
  {
    code: 'RPT-041',
    title: 'Reaperturas de cuentas',
    group: 'CONTROL',
    description:
      'Cuentas pagadas que se reabrieron: total original, total nuevo, motivo, quién y quién autorizó.',
    financial: false,
    audit: true,
    filters: ['period', 'branch', 'user'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('folio', 'Folio', 'text'),
        col('originalTotal', 'Total original', 'money'),
        col('newTotal', 'Total nuevo', 'money'),
        col('difference', 'Diferencia', 'money'),
        col('reason', 'Motivo', 'text'),
        col('user', 'Solicitó', 'text'),
        col('authorizedBy', 'Autorizó', 'text'),
        col('note', 'Nota', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT a.at, a.entity_id, a.before->>'folio' AS folio, (a.before->>'total')::numeric AS "originalTotal",
                   r.name AS reason, u.full_name AS "user", au.full_name AS "authorizedBy", a.note
            FROM audit_log a
            LEFT JOIN reasons r ON r.id = a.reason_id
            LEFT JOIN users u   ON u.id = a.user_id
            LEFT JOIN users au  ON au.id = a.authorized_by
            WHERE a.action = 'bill.reopen' AND a.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(a.at, a.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
              ${andEq('a.user_id', dbId(f.userId), '::uuid')}
            ORDER BY a.at LIMIT ${MAX_ROWS}`,
      );
      // La bitácora guarda el id de la API (ULID); el total nuevo es el de la cuenta hoy
      const billIds = [...new Set(data.map((r) => toDbId(String(r['entity_id']))))];
      const now = await db.bill.findMany({
        where: { id: { in: billIds } },
        select: { id: true, total: true, status: true },
      });
      for (const r of data) {
        const bill = now.find((b) => b.id === toDbId(String(r['entity_id'])));
        r['newTotal'] = bill?.status === 'PAGADA' ? bill.total : null;
        r['difference'] =
          bill?.status === 'PAGADA'
            ? bill.total.minus(new Prisma.Decimal(r['originalTotal'] as DecimalInput))
            : null;
      }
      const rows = shape(columns, data);
      const open = rows.filter((r) => r['newTotal'] === null).length;
      return {
        columns,
        rows,
        totals: null,
        notes: [
          ...(open > 0
            ? [
                `${open} cuenta(s) reabierta(s) todavía no se vuelven a cobrar: no tienen total nuevo.`,
              ]
            : []),
          ...cut(data),
        ],
      };
    },
  },
  {
    code: 'RPT-042',
    title: 'Descuentos',
    group: 'CONTROL',
    description:
      'Cada descuento de las cuentas cobradas: tipo, monto, motivo, quién lo aplicó y quién autorizó.',
    financial: false,
    audit: true,
    filters: ['period', 'branch', 'user'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('folio', 'Folio', 'text'),
        col('scope', 'Sobre', 'text'),
        col('rule', 'Descuento', 'text'),
        col('amount', 'Monto', 'money'),
        col('reason', 'Motivo', 'text'),
        col('user', 'Aplicó', 'text'),
        col('authorizedBy', 'Autorizó', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT created_at AS at, folio, CASE scope WHEN 'CUENTA' THEN 'Cuenta' ELSE 'Ítem' END AS scope,
                   CASE kind WHEN 'PCT' THEN trim_scale(value)::text || ' %' ELSE 'Monto fijo' END AS rule,
                   amount, reason, user_name AS "user", authorized_by AS "authorizedBy"
            FROM semantic.discounts WHERE ${inPeriod(f)} ${andEq('user_id', dbId(f.userId), '::uuid')}
            ORDER BY created_at LIMIT ${MAX_ROWS}`,
      );
      const rows = shape(columns, data);
      return { columns, rows, totals: totalsRow(columns, rows, ['amount']), notes: cut(data) };
    },
  },
  {
    code: 'RPT-043',
    title: 'Bitácora de auditoría',
    group: 'CONTROL',
    description: 'Todo lo que quedó registrado: quién, cuándo, desde qué dispositivo y qué cambió.',
    financial: false,
    audit: true,
    filters: ['period', 'branch', 'user', 'action'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('user', 'Usuario', 'text'),
        col('authorizedBy', 'Autorizó', 'text'),
        col('device', 'Dispositivo', 'text'),
        col('ip', 'IP', 'text'),
        col('action', 'Acción', 'text'),
        col('entity', 'Entidad', 'text'),
        col('before', 'Antes', 'text'),
        col('after', 'Después', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT a.at, u.full_name AS "user", au.full_name AS "authorizedBy", d.name AS device, a.ip,
                   a.action, concat_ws(' ', a.entity, a.entity_id) AS entity, a.before, a.after
            FROM audit_log a
            LEFT JOIN users u   ON u.id = a.user_id
            LEFT JOIN users au  ON au.id = a.authorized_by
            LEFT JOIN devices d ON d.id = a.device_id
            WHERE (a.branch_id IS NULL OR a.branch_id = ANY(${f.branches}::uuid[]))
              AND semantic.business_date(a.at, a.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
              ${andEq('a.user_id', dbId(f.userId), '::uuid')}
              ${f.action ? sql`AND a.action ILIKE ${`${f.action}%`}` : empty}
            ORDER BY a.at DESC LIMIT ${MAX_ROWS}`,
      );
      return { columns, rows: shape(columns, data), totals: null, notes: cut(data) };
    },
  },
  {
    code: 'RPT-044',
    title: 'Reimpresiones',
    group: 'CONTROL',
    description: 'Pre-cuentas y recibos que se volvieron a imprimir.',
    financial: false,
    audit: true,
    filters: ['period', 'branch', 'user'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('document', 'Documento', 'text'),
        col('folio', 'Folio', 'text'),
        col('user', 'Usuario', 'text'),
        col('device', 'Dispositivo', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT a.at,
                   CASE WHEN a.action LIKE '%precheck%' THEN 'Pre-cuenta' WHEN a.action LIKE '%receipt%' THEN 'Recibo'
                        ELSE a.action END AS document,
                   COALESCE(a.after->>'folio', a.before->>'folio', a.entity_id) AS folio,
                   u.full_name AS "user", d.name AS device
            FROM audit_log a
            LEFT JOIN users u   ON u.id = a.user_id
            LEFT JOIN devices d ON d.id = a.device_id
            WHERE a.action LIKE '%reprint%' AND a.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(a.at, a.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
              ${andEq('a.user_id', dbId(f.userId), '::uuid')}
            ORDER BY a.at LIMIT ${MAX_ROWS}`,
      );
      return { columns, rows: shape(columns, data), totals: null, notes: cut(data) };
    },
  },

  // ── Sin internet (#23, Docs/09) ───────────────────────────────────────────
  {
    code: 'RPT-060',
    title: 'Conflictos de sincronización',
    group: 'CONTROL',
    description:
      'Lo que pasó sin conexión y revisó (o falta revisar) el gerente: cobros por QR que no cuadran, ítems después de la pre-cuenta, copias sin original.',
    financial: false,
    audit: true,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('at', 'Fecha', 'datetime'),
        col('type', 'Tipo', 'text'),
        col('where', 'Mesa / folio', 'text'),
        col('device', 'Dispositivo', 'text'),
        col('status', 'Estado', 'text'),
        col('resolution', 'Resolución', 'text'),
        col('resolvedBy', 'Resolvió', 'text'),
        col('note', 'Nota', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT c.created_at AS at,
                   CASE c.type
                     WHEN 'PAGO_DUPLICADO' THEN 'Cobro repetido'
                     WHEN 'DIFERENCIA_DE_PAGO' THEN 'Cobro con otro monto'
                     WHEN 'ITEM_EN_CUENTA_PAGADA' THEN 'Ítems después de la pre-cuenta'
                     WHEN 'QR_SIN_ORIGEN' THEN 'Copia por QR sin original'
                     ELSE c.type END AS type,
                   concat_ws(' · ', c.detail->>'where', NULLIF(c.detail->>'folio', '—'), c.detail->>'billName') AS "where",
                   d.name AS device,
                   CASE c.status WHEN 'ABIERTO' THEN 'Por revisar' ELSE 'Resuelto' END AS status,
                   CASE c.resolution WHEN 'ACEPTADO' THEN 'Revisado' WHEN 'DESCARTADO' THEN 'Descartado' END AS resolution,
                   u.full_name AS "resolvedBy", c.note
            FROM sync_conflicts c
            LEFT JOIN devices d ON d.id = c.device_id
            LEFT JOIN users u   ON u.id = c.resolved_by
            WHERE c.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(c.created_at, c.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
            ORDER BY c.created_at LIMIT ${MAX_ROWS}`,
      );
      return { columns, rows: shape(columns, data), totals: null, notes: cut(data) };
    },
  },
  {
    code: 'RPT-061',
    title: 'Cortes de conexión',
    group: 'CONTROL',
    description:
      'Cuándo y cuánto tiempo estuvo cada dispositivo sin conexión, y cuántas acciones llegó a guardar.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('device', 'Dispositivo', 'text'),
        col('branch', 'Sucursal', 'text'),
        col('from', 'Inicio', 'datetime'),
        col('to', 'Fin', 'datetime'),
        col('duration', 'Duración', 'duration'),
        col('pending', 'Pendientes máx.', 'integer'),
        col('network', 'Red', 'text'),
      ];
      const data = await q(
        db,
        sql`SELECT d.name AS device, b.name AS branch, l.offline_from AS "from", l.offline_to AS "to",
                   l.duration_s AS duration, l.pending_ops_max AS pending, l.network_type AS network
            FROM connectivity_logs l
            JOIN devices d  ON d.id = l.device_id
            JOIN branches b ON b.id = l.branch_id
            WHERE l.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(l.offline_from, l.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
            ORDER BY l.offline_from LIMIT ${MAX_ROWS}`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: rows.length ? totalsRow(columns, rows, ['duration']) : null,
        notes: cut(data),
      };
    },
  },

  {
    code: 'RPT-062',
    title: 'Capturas de contingencia (papel)',
    group: 'CONTROL',
    description:
      'Comandas del talonario de papel que se pasaron al sistema al volver: con su hora real, quién la capturó y el folio que recibió.',
    financial: false,
    audit: false,
    filters: ['period', 'branch'],
    async run(db, f) {
      const columns = [
        col('number', 'Nº talonario', 'integer'),
        col('at', 'Fecha real', 'datetime'),
        col('place', 'Mesa / para llevar', 'text'),
        col('waiter', 'Mesero', 'text'),
        col('capturedBy', 'Capturó', 'text'),
        col('folio', 'Folio asignado', 'text'),
        col('status', 'Estado', 'text'),
        col('total', 'Total', 'money'),
      ];
      const data = await q(
        db,
        sql`SELECT o.paper_number AS number, o.paper_at AS at,
                   coalesce(o.customer_name, t.name) AS place,
                   w.full_name AS waiter,
                   (SELECT u.full_name FROM orders r JOIN users u ON u.id = r.sent_by
                     WHERE r.occupancy_id = o.id ORDER BY r.round_number LIMIT 1) AS "capturedBy",
                   string_agg(b.folio, ', ' ORDER BY b.folio) AS folio,
                   CASE WHEN bool_and(b.status = 'PAGADA') THEN 'Cobrada' ELSE 'Por cobrar' END AS status,
                   coalesce(sum(b.total), 0) AS total
            FROM occupancies o
            JOIN order_types t ON t.id = o.order_type_id
            JOIN users w       ON w.id = o.waiter_id
            LEFT JOIN bills b  ON b.occupancy_id = o.id AND b.status <> 'ELIMINADA'
            WHERE o.paper_number IS NOT NULL
              AND o.branch_id = ANY(${f.branches}::uuid[])
              AND semantic.business_date(o.paper_at, o.branch_id) BETWEEN ${f.from}::date AND ${f.to}::date
            GROUP BY o.id, t.name, w.full_name
            ORDER BY o.paper_number LIMIT ${MAX_ROWS}`,
      );
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: rows.length ? totalsRow(columns, rows, ['total']) : null,
        notes: cut(data),
      };
    },
  },

  // ── Rentabilidad y costeo 💰 ──────────────────────────────────────────────
  {
    code: 'RPT-050',
    title: 'Consumo teórico de insumos',
    group: 'COSTEO',
    description:
      'Cuánto de cada insumo debió usarse según lo vendido y las recetas (incluye la merma por cancelar después de listo).',
    financial: true,
    audit: false,
    filters: ['period', 'branch'],
    available: (ctx) => ctx.recipesOn,
    async run(db, f) {
      const columns = [
        col('ingredient', 'Insumo', 'text'),
        col('category', 'Categoría', 'text'),
        col('unit', 'Unidad', 'text'),
        col('quantity', 'Cantidad teórica', 'number'),
        col('cost', 'Costo teórico', 'money'),
      ];
      const usage = await theoreticalUsage(db, f);
      const rows = shape(columns, usage.rows);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['cost']),
        notes: usage.notes,
      };
    },
  },
  {
    code: 'RPT-051',
    title: 'Rentabilidad por platillo',
    group: 'COSTEO',
    description:
      'Ventas netas, costo teórico congelado al vender, margen y alerta contra el objetivo.',
    financial: true,
    audit: false,
    filters: ['period', 'branch', 'category'],
    available: (ctx) => ctx.recipesOn,
    async run(db, f) {
      const columns = [
        col('product', 'Producto', 'text'),
        col('units', 'Unidades', 'number'),
        col('net', 'Ventas netas', 'money'),
        col('cost', 'Costo teórico', 'money'),
        col('margin', 'Margen bruto', 'money'),
        col('marginPct', 'Margen %', 'percent'),
        col('costPct', '% de costo', 'percent'),
        col('target', 'Objetivo %', 'percent'),
        col('alert', 'Pasa el objetivo', 'boolean'),
      ];
      const [data, costed] = await Promise.all([
        q(
          db,
          sql`SELECT product_id, MAX(product) AS product, SUM(quantity) AS units, SUM(net_amount) AS net,
                     SUM(cost) AS cost, bool_and(cost IS NOT NULL) AS costed
              FROM semantic.sales_items
              WHERE ${inPeriod(f)} ${andEq('category_id', dbId(f.categoryId), '::uuid')}
              GROUP BY product_id ORDER BY net DESC`,
        ),
        listCostedProducts(db),
      ]);
      const targets = new Map(costed.map((p) => [p.productId, p.target.targetFoodCostPct]));
      let missing = 0;
      for (const r of data) {
        const target = targets.get(toApiId(String(r['product_id']))) ?? null;
        r['target'] = target;
        if (!r['costed']) {
          missing++;
          r['cost'] = r['margin'] = r['marginPct'] = r['costPct'] = r['alert'] = null;
          continue;
        }
        const net = new Prisma.Decimal(r['net'] as DecimalInput);
        const cost = new Prisma.Decimal(r['cost'] as DecimalInput);
        r['margin'] = net.minus(cost);
        r['marginPct'] = pct(net.minus(cost), net);
        r['costPct'] = pct(cost, net);
        r['alert'] = target !== null && r['costPct'] !== null && Number(r['costPct']) > target;
      }
      const rows = shape(columns, data);
      return {
        columns,
        rows,
        totals: totalsRow(columns, rows, ['units', 'net']),
        notes:
          missing > 0
            ? [
                `${missing} producto(s) vendido(s) sin receta (o sin costo al venderse): no tienen margen.`,
              ]
            : [],
      };
    },
  },
  {
    code: 'RPT-052',
    title: 'Lista de costeo actual',
    group: 'COSTEO',
    description:
      'Con los costos de hoy: costo teórico, precio sugerido, precio asignado, margen y alerta.',
    financial: true,
    audit: false,
    filters: ['category', 'onlyBelowTarget'],
    available: (ctx) => ctx.recipesOn,
    async run(db, f) {
      const columns = [
        col('product', 'Producto', 'text'),
        col('category', 'Categoría', 'text'),
        col('cost', 'Costo teórico', 'money'),
        col('suggested', 'Precio sugerido', 'money'),
        col('price', 'Precio asignado', 'money'),
        col('marginPct', 'Margen real %', 'percent'),
        col('target', 'Objetivo %', 'percent'),
        col('alert', 'Pasa el objetivo', 'boolean'),
      ];
      const list = await listCostedProducts(db, { belowTarget: f.onlyBelowTarget ?? false });
      const data = list
        .filter((p) => !f.categoryId || p.categoryId === f.categoryId)
        .map((p) => ({
          product: p.name,
          category: p.categoryName,
          cost: p.cost,
          suggested: p.suggestedPrice,
          price: p.price,
          marginPct: p.marginPct,
          target: p.target.targetFoodCostPct,
          alert: p.belowTarget,
        }));
      const missing = list.filter((p) => !p.hasRecipe).length;
      return {
        columns,
        rows: shape(columns, data),
        totals: null,
        notes: missing > 0 ? [`${missing} producto(s) sin receta: sin costo ni alerta.`] : [],
      };
    },
  },
];

export const reportByCode = (code: string) => REPORTS.find((r) => r.code === code);
