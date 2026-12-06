// Folios temporales sin conexión (Docs/09 §5): "<prefijo del dispositivo>-<4 dígitos>", ej. "M3-0005".
// La secuencia del dispositivo no se reinicia; después de 9999 vuelve a 0001.

export const TEMP_FOLIO_MAX = 9999;

/** Siguiente número de la secuencia local (1 … 9999, y vuelve a 1). */
export function nextTempSeq(last: number): number {
  return last >= TEMP_FOLIO_MAX || last < 0 ? 1 : last + 1;
}

/** "M3" + 5 → "M3-0005" */
export function formatTempFolio(prefix: string, seq: number): string {
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}
