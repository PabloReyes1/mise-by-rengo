// Módulo reports: dashboard del día, catálogo de reportes y exportación (Docs/12, Docs/08 §2.10).
// Dueño: Deniscito (H4 #24). Lee del esquema semantic (backend/sql/semantic), las mismas vistas que
// usa el asistente de IA (módulo ai).
import { reportsRoutes } from './reports.routes.js';

export const reportsModule = reportsRoutes;

/** Sucursales que el usuario puede consultar (también las usa el asistente de IA) */
export { resolveBranches } from './query.js';
