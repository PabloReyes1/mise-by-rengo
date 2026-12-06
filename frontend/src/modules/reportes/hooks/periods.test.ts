import { describe, expect, it } from 'vitest';
import { periodRange } from './periods.js';

// Lunes 30 de noviembre de 2026
const today = '2026-11-30';

describe('periodos sobre el día de negocio (Docs/12 §1)', () => {
  it('hoy y ayer', () => {
    expect(periodRange('today', today)).toEqual({ from: today, to: today });
    expect(periodRange('yesterday', today)).toEqual({ from: '2026-11-29', to: '2026-11-29' });
  });

  it('la semana empieza en lunes (también si hoy es domingo)', () => {
    expect(periodRange('thisWeek', today)).toEqual({ from: today, to: today });
    expect(periodRange('lastWeek', today)).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    // Domingo 29: su semana empezó el lunes 23
    expect(periodRange('thisWeek', '2026-11-29')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
  });

  it('meses y año', () => {
    expect(periodRange('thisMonth', today)).toEqual({ from: '2026-11-01', to: today });
    expect(periodRange('lastMonth', today)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(periodRange('lastMonth', '2026-01-15')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(periodRange('thisYear', today)).toEqual({ from: '2026-01-01', to: today });
  });

  it('últimos N días incluyen hoy', () => {
    expect(periodRange('last7', today)).toEqual({ from: '2026-11-24', to: today });
    expect(periodRange('last30', today).from).toBe('2026-11-01');
  });
});
