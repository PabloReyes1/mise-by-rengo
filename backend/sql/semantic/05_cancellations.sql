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
