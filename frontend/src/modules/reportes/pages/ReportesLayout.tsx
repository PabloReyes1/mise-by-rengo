// Área de reportes (/reportes, H4 #24): "Hoy" (dashboard del día, RF-150) y el catálogo de reportes
// (RF-170). Quien también administra vuelve a Administración desde aquí.
import { ArrowLeft } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { PlanUpgrade, useModule } from '../../../core/config/index.js';
import { hasPermission, useSession } from '../../../core/session/index.js';
import { cx } from '../../../core/ui/index.js';

const ADMIN_PERMISSIONS = ['config.restaurant', 'config.menu', 'config.users', 'config.roles'];

export function ReportesLayout() {
  const session = useSession();
  const { pathname } = useLocation();
  // Básico no trae dashboard ni reportes (RF-257): se muestra la invitación a Mise Pro
  const reportsOn = useModule('advancedReports');
  const tabs = [
    hasPermission(session, 'dashboard.view_all') || hasPermission(session, 'dashboard.view_own')
      ? { to: '/reportes', label: 'Hoy', end: true }
      : null,
    hasPermission(session, 'reports.view')
      ? { to: '/reportes/catalogo', label: 'Reportes', end: false }
      : null,
    // Asistente de IA (Docs/10 §9): con el módulo apagado se ve y abre la invitación a Pro
    hasPermission(session, 'reports.view') && hasPermission(session, 'ai.chat')
      ? { to: '/reportes/asistente', label: 'Asistente', end: true }
      : null,
  ].filter((t) => t !== null);
  const admin = ADMIN_PERMISSIONS.some((p) => hasPermission(session, p));

  if (tabs.length === 0)
    return <p className="text-base text-secondary">Tu usuario no tiene permisos de reportes.</p>;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Reportes" className="flex gap-1 rounded-md bg-surface p-1">
          {tabs.map((t) => {
            // "Reportes" sigue marcado dentro de un reporte (/reportes/RPT-001)
            const active = t.end
              ? pathname === t.to
              : pathname !== '/reportes' && pathname !== '/reportes/asistente';
            return (
              <Link
                key={t.to}
                to={t.to}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex min-h-12 items-center rounded-md px-5 text-base font-semibold no-underline',
                  active ? 'bg-primary text-white' : 'text-primary hover:bg-background',
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        {admin && (
          <Link
            to="/admin"
            className="flex min-h-12 items-center gap-2 rounded-md px-3 text-base font-semibold text-secondary no-underline hover:bg-surface"
          >
            <ArrowLeft aria-hidden className="size-5" />
            Administración
          </Link>
        )}
      </div>
      {reportsOn ? <Outlet /> : <PlanUpgrade module="advancedReports" />}
    </div>
  );
}
