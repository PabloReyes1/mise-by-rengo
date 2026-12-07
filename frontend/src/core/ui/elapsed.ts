// Tiempo transcurrido (Docs/18 §6c, principio 6): las mesas y los pedidos dicen cuánto llevan.
import { useEffect, useState } from 'react';

/** Minutos enteros desde `fromIso` hasta `now` (nunca negativo). */
export function elapsedMinutes(fromIso: string, now: number): number {
  const from = Date.parse(fromIso);
  if (Number.isNaN(from)) return 0;
  return Math.max(0, Math.floor((now - from) / 60_000));
}

/** "Recién", "12 min", "1 h", "1 h 05 min". */
export function elapsedLabel(minutes: number): string {
  if (minutes < 1) return 'Recién';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')} min`;
}

export type ElapsedLevel = 'ok' | 'warn' | 'late';

/** Nivel según dos umbrales en minutos (mesa: 60/90; cocina: 5/10, SC-76). */
export function elapsedLevel(minutes: number, warnAt: number, lateAt: number): ElapsedLevel {
  if (minutes >= lateAt) return 'late';
  if (minutes >= warnAt) return 'warn';
  return 'ok';
}

/** La hora actual, que se renueva cada `stepMs` (por defecto 30 s) para los contadores. */
export function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}
