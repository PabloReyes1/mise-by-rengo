-- Vistas del esquema semantic (Docs/07 §5). Generado desde backend/sql/semantic/*.sql: no editar aquí.

-- ===== 00_reloj.sql
-- Esquema semantic: la capa que leen los reportes y el chatbot (Docs/07 §5, Docs/12 §4 regla 2).
-- Los archivos se aplican en orden por su número (las vistas dependen de las anteriores).
-- Reloj de negocio: zona horaria de la sucursal (o la del restaurante) y hora de corte del día.
CREATE SCHEMA IF NOT EXISTS semantic;

-- Hora local de la sucursal
CREATE OR REPLACE FUNCTION semantic.local_time(ts timestamptz, branch uuid) RETURNS timestamp
LANGUAGE sql STABLE AS $$
  SELECT ts AT TIME ZONE COALESCE(
    (SELECT b.timezone FROM branches b WHERE b.id = branch),
    (SELECT s.timezone FROM client_settings s LIMIT 1),
    'UTC')
$$;

-- Día de negocio (Docs/12 §1): una venta a la 01:30 con corte 04:00 es del día anterior
CREATE OR REPLACE FUNCTION semantic.business_date(ts timestamptz, branch uuid) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT (semantic.local_time(ts, branch)
    - COALESCE((SELECT s.business_day_cutoff FROM client_settings s LIMIT 1), '00:00')::interval)::date
$$;

-- ===== 01_bills_paid.sql
-- Cuenta pagada (Docs/12 §1 "Cuenta válida"). Su fecha es la del último cobro.
-- Sin NIT ni datos del cliente (Docs/07 §5).
CREATE OR REPLACE VIEW semantic.bills_paid AS
SELECT
  b.id                                           AS bill_id,
  b.folio,
  o.branch_id,
  semantic.business_date(b.paid_at, o.branch_id) AS business_date,
  semantic.local_time(b.paid_at, o.branch_id)    AS paid_local,
  b.paid_at,
  b.occupancy_id,
  o.waiter_id,
  w.full_name                                    AS waiter,
  ot.code                                        AS order_type_code,
  ot.name                                        AS order_type,
  ot.requires_table,
  o.table_id,
  t.name                                         AS table_name,
  o.guests,
  b.subtotal,
  b.discount_total                               AS discount,
  b.tip_amount                                   AS tip,
  b.total,
  b.total - b.tip_amount                         AS net_sales,
  b.paid_by,
  b.shift_id,
  b.reopen_count
FROM bills b
JOIN occupancies o        ON o.id = b.occupancy_id
JOIN order_types ot       ON ot.id = o.order_type_id
LEFT JOIN users w         ON w.id = o.waiter_id
LEFT JOIN dining_tables t ON t.id = o.table_id
WHERE b.status = 'PAGADA' AND b.paid_at IS NOT NULL;

-- ===== 02_sales_items.sql
-- Ítem vendido: no cancelado, de una cuenta pagada (Docs/12 §1).
-- net_amount = line_total − descuento del ítem − parte del descuento de la cuenta (prorrateo por
-- line_total). cost = cantidad × costo congelado al vender (RF-139; ya incluye modificadores y
-- componentes); null si el producto no tenía receta.
CREATE OR REPLACE VIEW semantic.sales_items AS
WITH item_disc AS (
  SELECT order_item_id, SUM(amount) AS amount FROM applied_discounts
  WHERE order_item_id IS NOT NULL GROUP BY order_item_id
), bill_disc AS (
  SELECT bill_id, SUM(amount) AS amount FROM applied_discounts
  WHERE bill_id IS NOT NULL GROUP BY bill_id
), sold AS (
  SELECT
    i.*,
    bp.occupancy_id, bp.branch_id, bp.business_date, bp.paid_local, bp.waiter_id, bp.waiter,
    bp.order_type_code, bp.order_type, bp.subtotal,
    COALESCE(idd.amount, 0) AS item_discount,
    CASE WHEN bp.subtotal > 0 THEN COALESCE(bd.amount, 0) * i.line_total / bp.subtotal ELSE 0 END
      AS bill_discount_share
  FROM order_items i
  JOIN semantic.bills_paid bp ON bp.bill_id = i.bill_id
  LEFT JOIN item_disc idd     ON idd.order_item_id = i.id
  LEFT JOIN bill_disc bd      ON bd.bill_id = i.bill_id
  WHERE i.status <> 'CANCELADO'
)
SELECT
  s.id                                            AS item_id,
  s.bill_id,
  s.occupancy_id,
  s.branch_id,
  s.business_date,
  EXTRACT(HOUR FROM s.paid_local)::int            AS hour,
  EXTRACT(ISODOW FROM s.paid_local)::int          AS weekday,
  s.waiter_id,
  s.waiter,
  s.order_type_code,
  s.order_type,
  s.product_id,
  s.product_name_snapshot                         AS product,
  p.category_id,
  c.name                                          AS category,
  s.quantity,
  s.line_total                                    AS gross_amount,
  s.item_discount + s.bill_discount_share         AS discount,
  s.line_total - s.item_discount - s.bill_discount_share AS net_amount,
  s.quantity * s.unit_cost_snapshot               AS cost
FROM sold s
LEFT JOIN products p   ON p.id = s.product_id
LEFT JOIN categories c ON c.id = p.category_id;

-- ===== 03_payments.sql
-- Pago aplicado de una cuenta pagada (Docs/12 §1 "Total cobrado"). amount ya viene sin el cambio.
CREATE OR REPLACE VIEW semantic.payments AS
SELECT
  pay.id          AS payment_id,
  bp.bill_id,
  bp.branch_id,
  bp.business_date,
  pm.id           AS method_id,
  pm.name         AS method,
  pm.kind         AS method_kind,
  pay.amount,
  pay.shift_id,
  pay.received_by,
  u.full_name     AS received_by_name,
  pay.created_at
FROM payments pay
JOIN semantic.bills_paid bp ON bp.bill_id = pay.bill_id
JOIN payment_methods pm     ON pm.id = pay.method_id
LEFT JOIN users u           ON u.id = pay.received_by
WHERE pay.status = 'APLICADO';

-- ===== 04_kitchen_times.sql
-- Pedido enviado a cocina con sus tiempos en segundos (Docs/12 §1). La entrega automática
-- (delivered_auto) no cuenta como tiempo de entrega.
CREATE OR REPLACE VIEW semantic.kitchen_times AS
SELECT
  o.id            AS order_id,
  o.branch_id,
  semantic.business_date(o.sent_at, o.branch_id)                      AS business_date,
  EXTRACT(HOUR FROM semantic.local_time(o.sent_at, o.branch_id))::int AS hour,
  o.folio,
  o.status,
  o.sent_at,
  oc.waiter_id,
  t.name          AS table_name,
  EXTRACT(EPOCH FROM (o.accepted_at - o.sent_at))  AS wait_s,
  EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at)) AS prep_s,
  CASE WHEN o.delivered_auto THEN NULL
       ELSE EXTRACT(EPOCH FROM (o.delivered_at - o.ready_at)) END AS delivery_s
FROM orders o
JOIN occupancies oc       ON oc.id = o.occupancy_id
LEFT JOIN dining_tables t ON t.id = oc.table_id
WHERE o.status <> 'CANCELADO';

-- ===== 05_cancellations.sql
-- Ítem cancelado (Docs/12 RPT-040). Monto = line_total del ítem. after_ready = merma.
CREATE OR REPLACE VIEW semantic.cancellations AS
SELECT
  i.id                    AS item_id,
  o.branch_id,
  semantic.business_date(i.cancelled_at, o.branch_id) AS business_date,
  i.cancelled_at,
  o.folio,
  i.product_name_snapshot AS product,
  i.quantity,
  i.line_total            AS amount,
  r.name                  AS reason,
  i.cancelled_by          AS user_id,
  u.full_name             AS user_name,
  a.full_name             AS authorized_by,
  i.cancel_after_ready    AS after_ready,
  oc.waiter_id
FROM order_items i
JOIN orders o       ON o.id = i.order_id
JOIN occupancies oc ON oc.id = o.occupancy_id
LEFT JOIN reasons r ON r.id = i.cancel_reason_id
LEFT JOIN users u   ON u.id = i.cancelled_by
LEFT JOIN users a   ON a.id = i.authorized_by
WHERE i.status = 'CANCELADO' AND i.cancelled_at IS NOT NULL;

-- ===== 06_discounts.sql
-- Descuento aplicado (Docs/12 RPT-042). Cuenta en el día de negocio de su cuenta pagada;
-- los de cuentas que no se cobraron no son ventas y no cuentan.
CREATE OR REPLACE VIEW semantic.discounts AS
SELECT
  d.id          AS discount_id,
  bp.branch_id,
  bp.business_date,
  d.created_at,
  bp.folio,
  CASE WHEN d.order_item_id IS NULL THEN 'CUENTA' ELSE 'ITEM' END AS scope,
  d.kind,
  d.value,
  d.amount,
  r.name        AS reason,
  d.applied_by  AS user_id,
  u.full_name   AS user_name,
  a.full_name   AS authorized_by
FROM applied_discounts d
LEFT JOIN order_items i     ON i.id = d.order_item_id
JOIN semantic.bills_paid bp ON bp.bill_id = COALESCE(d.bill_id, i.bill_id)
LEFT JOIN reasons r         ON r.id = d.reason_id
LEFT JOIN users u           ON u.id = d.applied_by
LEFT JOIN users a           ON a.id = d.authorized_by;

-- ===== 07_shifts.sql
-- Turno de caja con su corte (Docs/12 RPT-030). Su día de negocio es el de la apertura.
CREATE OR REPLACE VIEW semantic.shifts AS
SELECT
  s.id            AS shift_id,
  r.branch_id,
  semantic.business_date(s.opened_at, r.branch_id) AS business_date,
  r.id            AS register_id,
  r.name          AS register,
  s.opened_by     AS cashier_id,
  u.full_name     AS cashier,
  s.opened_at,
  s.closed_at,
  s.status,
  s.closed_offline,
  s.opening_float,
  s.provisional_expected_cash,
  s.expected_cash AS expected,
  s.counted_cash  AS counted,
  s.difference,
  s.comment
FROM shifts s
JOIN cash_registers r ON r.id = s.cash_register_id
LEFT JOIN users u     ON u.id = s.opened_by;
