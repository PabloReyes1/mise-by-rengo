import { describe, expect, it } from 'vitest';
import { initialsOf } from './AuthLayout.js';

describe('initialsOf', () => {
  it('toma la primera y la última palabra con peso', () => {
    expect(initialsOf('Restaurante de Prueba')).toBe('RP');
    expect(initialsOf('La Fonda de Doña Lupe')).toBe('LL');
  });
  it('una sola palabra da una letra', () => {
    expect(initialsOf('mise')).toBe('M');
  });
  it('vacío cae en M', () => {
    expect(initialsOf('   ')).toBe('M');
  });
});
