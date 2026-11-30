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
