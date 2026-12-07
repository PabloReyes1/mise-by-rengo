// Cálculos puros de la guía de UX del POS (Docs/18 §6c): propina por
// porcentaje, filtro "Mis mesas / Todas" y búsqueda de productos. Sin React, con pruebas.
import type { FloorTable } from '@mise/shared/contracts/floor';
import type { ModifierGroup } from '@mise/shared/contracts/catalog';
import { fromCents, toCents } from '@mise/shared/domain/billing';

/** Porcentajes de propina que se ofrecen: 0 %, 10 %, 15 % y el sugerido del restaurante. */
export function tipPercentOptions(suggestedPct: number | null): number[] {
  const set = new Set([0, 10, 15]);
  if (suggestedPct !== null && suggestedPct > 0) set.add(suggestedPct);
  return [...set].sort((a, b) => a - b);
}

/** Propina sugerida: la del restaurante o 10 % si la propina está activa y no tiene valor. */
export function suggestedTipPct(tips: { suggestedPct: string | null } | undefined): number {
  const n = tips?.suggestedPct ? Number(tips.suggestedPct) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 10;
}

/** Propina de `pct` % sobre `total`, redondeada al centavo. */
export function tipForPct(total: string, pct: number): string {
  return fromCents(Math.round((toCents(total) * pct) / 100));
}

export type FloorScope = 'mine' | 'all';

/**
 * "Mis mesas" por defecto si otro mesero tiene mesas abiertas; "Todas" si solo atiende uno
 * (Docs/18 §6c).
 */
export function defaultFloorScope(tables: FloorTable[], myId: string | undefined): FloorScope {
  return tables.some((t) => t.occupancy && t.occupancy.waiterId !== myId) ? 'mine' : 'all';
}

/** En "Mis mesas" se ven las mías y las libres (para poder abrir una). */
export function inScope(table: FloorTable, scope: FloorScope, myId: string | undefined): boolean {
  if (scope === 'all') return true;
  if (table.status === 'LIBRE') return true;
  return table.occupancy?.waiterId === myId;
}

/** Texto sin tildes y en minúsculas, para buscar "cafe" y encontrar "Café". */
export function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export function matchesSearch(name: string, query: string): boolean {
  const q = normalizeText(query);
  return q === '' || normalizeText(name).includes(q);
}

/** Mínimo real de un grupo: un grupo obligatorio pide al menos 1. */
export const groupMin = (g: Pick<ModifierGroup, 'minSelect' | 'required'>) =>
  Math.max(g.minSelect, g.required ? 1 : 0);

/** Grupos obligatorios primero, sin cambiar el orden dentro de cada bloque (como Toast). */
export function requiredFirst<T extends Pick<ModifierGroup, 'minSelect' | 'required'>>(
  groups: readonly T[],
): T[] {
  return [...groups.filter((g) => groupMin(g) > 0), ...groups.filter((g) => groupMin(g) === 0)];
}

/** Agrega o quita una nota rápida ("Sin cebolla") del texto de la nota, separadas por coma. */
export function toggleNoteChip(note: string, chip: string): string {
  const parts = note
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const has = parts.some((p) => normalizeText(p) === normalizeText(chip));
  const next = has
    ? parts.filter((p) => normalizeText(p) !== normalizeText(chip))
    : [...parts, chip];
  return next.join(', ');
}

export const hasNoteChip = (note: string, chip: string) =>
  note.split(',').some((p) => normalizeText(p) === normalizeText(chip));
