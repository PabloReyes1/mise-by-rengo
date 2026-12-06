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
