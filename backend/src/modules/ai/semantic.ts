// Vistas que ve el asistente (Docs/10 §3.1). El SQL del modelo corre debajo de un WITH que define
// cada vista con el mismo nombre que en `semantic`, ya filtrada por las sucursales del usuario ($1)
// y con los costos en NULL sin reports.financial ($2). Con search_path = pg_temp un nombre sin
// esquema solo encuentra estos CTE, y la validación rechaza `semantic.` y `public.`.

/** $1 = sucursales visibles (uuid[]), $2 = puede ver costos y caja (boolean) */
const IN_BRANCH = 'branch_id = ANY($1::uuid[])';
const FINANCIAL = '$2::boolean';
const cost = (col: string) => `CASE WHEN ${FINANCIAL} THEN ${col} END AS ${col}`;

interface ViewDef {
  name: string;
  /** Columnas para el modelo (Docs/10 §3.1) */
  doc: string;
  sql: string;
}

const VIEWS: ViewDef[] = [
  {
    name: 'bills_paid',
    doc: 'una fila por cuenta pagada: bill_id, folio, branch_id, business_date (date), paid_local (timestamp local), occupancy_id, waiter, order_type_code, order_type, requires_table, table_name, guests, subtotal, discount, tip, total (incluye propina), net_sales (= total − tip), reopen_count',
    sql: `SELECT bill_id, folio, branch_id, business_date, paid_local, occupancy_id, waiter,
                 order_type_code, order_type, requires_table, table_name, guests, subtotal, discount,
                 tip, total, net_sales, reopen_count
          FROM semantic.bills_paid WHERE ${IN_BRANCH}`,
  },
  {
    name: 'sales_items',
    doc: 'una fila por ítem vendido (no cancelado, de cuenta pagada): item_id, bill_id, occupancy_id, branch_id, business_date, hour (0-23), weekday (1 = lunes … 7 = domingo), waiter, order_type, product, category, quantity, gross_amount, discount, net_amount (ya sin descuentos), cost (costo teórico; NULL si no tiene receta o si el usuario no ve costos)',
    sql: `SELECT item_id, bill_id, occupancy_id, branch_id, business_date, hour, weekday, waiter,
                 order_type, product, category, quantity, gross_amount, discount, net_amount,
                 ${cost('cost')}
          FROM semantic.sales_items WHERE ${IN_BRANCH}`,
  },
  {
    name: 'payments',
    doc: 'una fila por pago aplicado de una cuenta pagada: payment_id, bill_id, branch_id, business_date, method (nombre, ej. "Efectivo"), method_kind (CASH | CARD | TRANSFER | OTHER), amount, received_by_name',
    sql: `SELECT payment_id, bill_id, branch_id, business_date, method, method_kind, amount,
                 received_by_name
          FROM semantic.payments WHERE ${IN_BRANCH}`,
  },
  {
    name: 'kitchen_times',
    doc: 'una fila por pedido enviado a cocina: order_id, branch_id, business_date, hour, folio, status, table_name, wait_s (espera hasta aceptar), prep_s (preparación), delivery_s (entrega; NULL si fue automática) — en segundos',
    sql: `SELECT order_id, branch_id, business_date, hour, folio, status, table_name, wait_s, prep_s,
                 delivery_s
          FROM semantic.kitchen_times WHERE ${IN_BRANCH}`,
  },
  {
    name: 'cancellations',
    doc: 'una fila por ítem cancelado: item_id, branch_id, business_date, folio, product, quantity, amount, reason, user_name, authorized_by, after_ready (true = ya estaba listo, es merma)',
    sql: `SELECT item_id, branch_id, business_date, folio, product, quantity, amount, reason,
                 user_name, authorized_by, after_ready
          FROM semantic.cancellations WHERE ${IN_BRANCH}`,
  },
  {
    name: 'discounts',
    doc: 'una fila por descuento aplicado en una cuenta pagada: discount_id, branch_id, business_date, folio, scope (CUENTA | ITEM), kind (PCT | AMOUNT), value, amount, reason, user_name, authorized_by',
    sql: `SELECT discount_id, branch_id, business_date, folio, scope, kind, value, amount, reason,
                 user_name, authorized_by
          FROM semantic.discounts WHERE ${IN_BRANCH}`,
  },
  {
    name: 'shifts',
    doc: 'una fila por turno de caja (vacía si el usuario no ve caja): shift_id, branch_id, business_date, register, cashier, opened_at, closed_at, status, opening_float, expected, counted, difference',
    sql: `SELECT shift_id, branch_id, business_date, register, cashier, opened_at, closed_at, status,
                 opening_float, expected, counted, difference
          FROM semantic.shifts WHERE ${IN_BRANCH} AND ${FINANCIAL}`,
  },
  {
    name: 'branches',
    doc: 'sucursales visibles: branch_id, name',
    sql: `SELECT branch_id, name FROM semantic.branches WHERE ${IN_BRANCH}`,
  },
  {
    name: 'contexto',
    doc: 'una fila: hoy (date, día de negocio de hoy). Úsala para fechas relativas: (SELECT hoy FROM contexto)',
    sql: `SELECT semantic.business_date(now(), ($1::uuid[])[1]) AS hoy`,
  },
];

export const VIEW_NAMES = VIEWS.map((v) => v.name);

const CTE_PREFIX = VIEWS.map((v) => `${v.name} AS NOT MATERIALIZED (${v.sql})`).join(',\n');

export const SCHEMA_DOC = VIEWS.map((v) => `- ${v.name}(${v.doc})`).join('\n');

/**
 * SQL completo: las vistas filtradas + el SQL del modelo como subconsulta (los CTE se ven dentro de
 * subconsultas anidadas, así el modelo puede usar su propio WITH) + límite de filas.
 */
export function buildScopedSql(modelSql: string, rowLimit: number): string {
  return `WITH ${CTE_PREFIX}\nSELECT * FROM (\n${modelSql}\n) AS __q LIMIT ${rowLimit}`;
}
