-- Esquema semantic: la capa que leen los reportes y el chatbot (Docs/07 §5, Docs/12 §4 regla 2).
-- Los archivos se aplican en orden por su número (las vistas dependen de las anteriores).
-- Reloj de negocio: zona horaria de la sucursal (o la del restaurante) y hora de corte del día.
-- Las tablas van con esquema (public.) porque el asistente consulta con search_path = pg_temp, y
-- las funciones corren con los permisos de quien consulta (rol _ro: ver 99_permisos_ro.sql).
CREATE SCHEMA IF NOT EXISTS semantic;

-- Hora local de la sucursal
CREATE OR REPLACE FUNCTION semantic.local_time(ts timestamptz, branch uuid) RETURNS timestamp
LANGUAGE sql STABLE AS $$
  SELECT ts AT TIME ZONE COALESCE(
    (SELECT b.timezone FROM public.branches b WHERE b.id = branch),
    (SELECT s.timezone FROM public.client_settings s LIMIT 1),
    'UTC')
$$;

-- Día de negocio (Docs/12 §1): una venta a la 01:30 con corte 04:00 es del día anterior
CREATE OR REPLACE FUNCTION semantic.business_date(ts timestamptz, branch uuid) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT (semantic.local_time(ts, branch)
    - COALESCE((SELECT s.business_day_cutoff FROM public.client_settings s LIMIT 1), '00:00')::interval)::date
$$;
