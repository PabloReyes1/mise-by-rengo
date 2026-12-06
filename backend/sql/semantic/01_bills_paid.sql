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
