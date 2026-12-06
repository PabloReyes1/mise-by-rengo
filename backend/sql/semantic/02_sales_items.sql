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
