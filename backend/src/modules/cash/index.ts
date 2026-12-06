// Módulo cash: cajas, turnos y movimientos (Docs/07 §4.5, Docs/08 §2.8). Dueño: Pablito;
// reasignado a Deniscito (doc 17 §3.1, H3).
import { cashRoutes } from './cash.routes.js';

export const cashModule = cashRoutes;
export { offlineClosedShiftFor, recalcOfflineShift } from './close.service.js';
