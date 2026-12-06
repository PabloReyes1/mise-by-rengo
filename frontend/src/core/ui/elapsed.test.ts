import { describe, expect, it } from 'vitest';
import { elapsedLabel, elapsedLevel, elapsedMinutes } from './elapsed.js';

describe('tiempo transcurrido', () => {
  it('cuenta minutos enteros y nunca negativos', () => {
    const now = Date.parse('2026-12-06T20:00:00Z');
    expect(elapsedMinutes('2026-12-06T19:14:30Z', now)).toBe(45);
    expect(elapsedMinutes('2026-12-06T20:05:00Z', now)).toBe(0);
  });
  it('etiqueta corta', () => {
    expect(elapsedLabel(0)).toBe('Recién');
    expect(elapsedLabel(12)).toBe('12 min');
    expect(elapsedLabel(60)).toBe('1 h');
    expect(elapsedLabel(65)).toBe('1 h 05 min');
  });
  it('niveles con dos umbrales', () => {
    expect(elapsedLevel(59, 60, 90)).toBe('ok');
    expect(elapsedLevel(60, 60, 90)).toBe('warn');
    expect(elapsedLevel(95, 60, 90)).toBe('late');
  });
});
