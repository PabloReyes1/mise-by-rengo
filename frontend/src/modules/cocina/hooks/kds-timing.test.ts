import { describe, expect, it } from 'vitest';
import { minutesSince, urgency } from './kds-timing.js';

describe('tiempos del KDS (Docs/05 paso 6)', () => {
  it('cuenta minutos enteros desde el envío', () => {
    const sent = '2026-11-23T12:00:00Z';
    expect(minutesSince(sent, Date.parse('2026-11-23T12:09:59Z'))).toBe(9);
    expect(minutesSince(sent, Date.parse('2026-11-23T11:59:00Z'))).toBe(0);
  });

  it('a tiempo, atención (5 min) y atrasado (10 min) por defecto (Docs/18 §6c)', () => {
    expect(urgency(4)).toBe('onTime');
    expect(urgency(5)).toBe('warn');
    expect(urgency(9)).toBe('warn');
    expect(urgency(10)).toBe('late');
  });

  it('respeta los umbrales configurados', () => {
    expect(urgency(9, { warnMin: 10, lateMin: 20 })).toBe('onTime');
    expect(urgency(20, { warnMin: 10, lateMin: 20 })).toBe('late');
  });
});
