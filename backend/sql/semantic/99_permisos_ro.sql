-- Permisos del rol de solo lectura del asistente de IA (Docs/10 §3, SC-83). Va al final: después de
-- crear todas las vistas. El rol se llama <base>_ro (nuevo-cliente.sh: mise_<cliente> y
-- mise_<cliente>_ro); si no existe (desarrollo, pruebas, base restaurada temporal) no hace nada.
-- Las funciones del reloj corren con los permisos de quien consulta, por eso el rol necesita leer
-- la zona horaria y la hora de corte (solo esas columnas).
DO $$
DECLARE
  ro text := current_database() || '_ro';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ro) THEN
    EXECUTE format('GRANT USAGE ON SCHEMA semantic TO %I', ro);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA semantic TO %I', ro);
    EXECUTE format('GRANT SELECT (id, timezone) ON public.branches TO %I', ro);
    EXECUTE format('GRANT SELECT (timezone, business_day_cutoff) ON public.client_settings TO %I', ro);
  END IF;
END
$$;
