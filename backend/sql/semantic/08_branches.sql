-- Sucursal con su nombre, para que el asistente de IA nombre las sucursales (Docs/10 §3.1).
CREATE OR REPLACE VIEW semantic.branches AS
SELECT
  b.id     AS branch_id,
  b.name,
  b.active
FROM branches b;
