import { describe, expect, it } from 'vitest';
import { formatTempFolio, nextTempSeq } from './index.js';

describe('folios temporales', () => {
  it('formatea con 4 dígitos', () => {
    expect(formatTempFolio('M3', 5)).toBe('M3-0005');
    expect(formatTempFolio('C1', 1234)).toBe('C1-1234');
  });
  it('la secuencia sigue y vuelve a 1 después de 9999', () => {
    expect(nextTempSeq(0)).toBe(1);
    expect(nextTempSeq(41)).toBe(42);
    expect(nextTempSeq(9999)).toBe(1);
  });
});
