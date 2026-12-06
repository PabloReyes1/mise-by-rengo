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
