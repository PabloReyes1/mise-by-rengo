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
