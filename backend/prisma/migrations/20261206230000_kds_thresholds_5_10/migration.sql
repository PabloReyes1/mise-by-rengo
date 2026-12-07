-- Umbrales del KDS por defecto 5 / 10 min (Docs/18 §6c, SC-76). Solo cambia el valor por defecto:
-- los restaurantes que ya los configuraron conservan los suyos.
ALTER TABLE "client_settings" ALTER COLUMN "kds_thresholds" SET DEFAULT '{"warnMin": 5, "lateMin": 10, "from": "SENT"}';
