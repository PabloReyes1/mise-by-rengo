// Piezas comunes de las pantallas de Administración (Docs/18 §6c): encabezado con la acción
// principal a la derecha, estado vacío que dice qué hacer después, carga y error. Así todas las
// secciones se ven y se leen igual.
import { CircleAlert, Inbox, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  /** Acción principal (y secundarias) a la derecha; abajo en pantallas angostas */
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-accent pb-4">
      <div className="flex min-w-0 max-w-3xl flex-col gap-1">
        <h1 className="text-xl font-bold">{title}</h1>
        {description && <p className="text-base text-secondary">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Vacío con la acción siguiente ("Agrega tu primera categoría"). Fondo claro: texto primary. */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-accent bg-background px-4 py-10 text-center">
      <Icon aria-hidden className="size-8 text-secondary" />
      <p className="text-lg font-bold">{title}</p>
      {description && <p className="max-w-md text-base text-secondary">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageLoading({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <p role="status" className="text-base text-secondary">
        {label}
      </p>
      <div aria-hidden className="flex flex-col gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-14 rounded-md bg-surface motion-safe:animate-pulse" />
        ))}
      </div>
    </div>
  );
}

export function PageError({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="flex items-center gap-2 rounded-md border-2 border-error bg-background px-4 py-3 text-base"
    >
      <CircleAlert aria-hidden className="size-5 shrink-0 text-error" />
      {message} Revisa la conexión y vuelve a abrir la sección.
    </p>
  );
}
