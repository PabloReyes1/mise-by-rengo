// Fila de pestañas o chips con desplazamiento horizontal (zonas, categorías). Cuando hay más a la
// derecha o a la izquierda, un degradado y una flecha lo indican (Docs/18 §6c); la flecha
// también desplaza la fila, para quien no puede deslizar.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../../../core/ui/index.js';

export function ScrollRow({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, children]);

  const nudge = (dir: 1 | -1) =>
    ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.7, behavior: 'smooth' });

  return (
    <nav aria-label={label} className={cx('relative -mx-4', className)}>
      <div
        ref={ref}
        onScroll={measure}
        className="overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {edges.left && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={() => nudge(-1)}
          className="absolute inset-y-0 left-0 flex w-12 items-center justify-start bg-linear-to-r from-background from-40% to-transparent pl-1 text-secondary"
        >
          <ChevronLeft className="size-6" />
        </button>
      )}
      {edges.right && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={() => nudge(1)}
          className="absolute inset-y-0 right-0 flex w-12 items-center justify-end bg-linear-to-l from-background from-40% to-transparent pr-1 text-secondary"
        >
          <ChevronRight className="size-6" />
        </button>
      )}
    </nav>
  );
}

/** Chip de una fila (zona o categoría): activo en primary, los demás de contorno. */
export function ChipButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={active || undefined}
      onClick={onClick}
      className={cx(
        'flex min-h-12 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-base font-semibold',
        active
          ? 'border-primary bg-primary text-white'
          : 'border-secondary bg-background text-secondary hover:bg-surface',
      )}
    >
      {children}
    </button>
  );
}
