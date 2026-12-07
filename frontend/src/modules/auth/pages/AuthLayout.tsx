// Marco de las pantallas sin sesión: logo y nombre del restaurante arriba y el contenido centrado.
// Rediseño 2026-12-06 (Docs/18 §6c): en celular ocupa la pantalla; desde tablet es una tarjeta
// compacta centrada, como el login por PIN de los POS comerciales.
import { CircleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { usePublicConfig } from '../../../core/config/index.js';

/** Iniciales para el monograma cuando el restaurante no tiene logo: "Restaurante de Prueba" → "RP". */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-ZÁÉÍÓÚÑ0-9]/.test(w))
    .filter(Boolean);
  const letters = (words.length > 1 ? [words[0]!, words[words.length - 1]!] : words)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return letters || 'M';
}

function BrandMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken)
    return (
      <img
        src={logoUrl}
        alt=""
        onError={() => setBroken(true)}
        className="size-14 shrink-0 rounded-md object-contain"
      />
    );
  return (
    <span
      aria-hidden
      className="flex size-14 shrink-0 items-center justify-center rounded-md bg-primary text-xl font-bold text-white"
    >
      {initialsOf(name)}
    </span>
  );
}

export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const { data } = usePublicConfig();
  const name = data?.tradeName ?? 'Mise';
  return (
    <main className="flex min-h-dvh flex-col bg-background px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:items-center sm:justify-center sm:bg-surface sm:px-6">
      <section className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 sm:max-w-md sm:flex-none sm:rounded-md sm:border sm:border-accent sm:bg-background sm:p-6">
        <header className="flex items-center gap-4">
          <BrandMark name={name} logoUrl={data?.logoUrl ?? null} />
          <div className="flex min-w-0 flex-col">
            <p className="truncate text-base font-semibold text-secondary">{name}</p>
            <h1 className="text-2xl leading-tight font-bold">{title}</h1>
            {description && <p className="text-sm text-secondary">{description}</p>}
          </div>
        </header>
        {children}
      </section>
    </main>
  );
}

/** Mensaje de error con ícono + texto primary (Docs/18 §4.1). */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border-2 border-error bg-background px-4 py-3 text-base"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
      <span>
        <strong className="block font-bold">No se pudo entrar</strong>
        {message}
      </span>
    </p>
  );
}
