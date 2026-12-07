import type { FloorTable } from '@mise/shared/contracts/floor';
import { describe, expect, it } from 'vitest';
import {
  defaultFloorScope,
  hasNoteChip,
  inScope,
  matchesSearch,
  quickCashAmounts,
  requiredFirst,
  suggestedTipPct,
  tipForPct,
  tipPercentOptions,
  toggleNoteChip,
} from './pos-helpers.js';

describe('quickCashAmounts: siguientes billetes sobre el total', () => {
  it('Q87.50 → Q100 y Q200 (sin repetir)', () => {
    expect(quickCashAmounts('87.50')).toEqual(['100.00', '200.00']);
  });
  it('Q23 → Q40, Q50, Q100', () => {
    expect(quickCashAmounts('23.00')).toEqual(['40.00', '50.00', '100.00']);
  });
  it('un total redondo ofrece el billete siguiente, no el mismo monto', () => {
    expect(quickCashAmounts('100.00')).toEqual(['120.00', '150.00', '200.00']);
  });
  it('montos grandes y límite', () => {
    expect(quickCashAmounts('1234.50', 2)).toEqual(['1240.00', '1250.00']);
  });
  it('cero o inválido: nada', () => {
    expect(quickCashAmounts('0.00')).toEqual([]);
  });
});

describe('propina', () => {
  it('opciones 0/10/15 más la sugerida, sin repetir', () => {
    expect(tipPercentOptions(10)).toEqual([0, 10, 15]);
    expect(tipPercentOptions(12)).toEqual([0, 10, 12, 15]);
    expect(tipPercentOptions(null)).toEqual([0, 10, 15]);
  });
  it('sugerida: la del restaurante o 10 %', () => {
    expect(suggestedTipPct({ suggestedPct: '12.50' })).toBe(12.5);
    expect(suggestedTipPct({ suggestedPct: null })).toBe(10);
    expect(suggestedTipPct(undefined)).toBe(10);
  });
  it('se redondea al centavo', () => {
    expect(tipForPct('87.55', 10)).toBe('8.76');
    expect(tipForPct('87.55', 0)).toBe('0.00');
  });
});

const table = (over: Partial<FloorTable>): FloorTable => ({
  id: 'T',
  zoneId: 'Z',
  name: '1',
  capacity: 4,
  shape: 'SQUARE',
  posX: null,
  posY: null,
  width: null,
  height: null,
  status: 'LIBRE',
  active: true,
  currentOccupancyId: null,
  version: 0,
  occupancy: null,
  joinedTo: null,
  service: null,
  ...over,
});
const occ = (waiterId: string) => ({
  id: 'O',
  waiterId,
  waiterName: 'X',
  guests: 2,
  openedAt: '2026-12-06T18:00:00Z',
  version: 0,
  pendingTotal: '0.00',
});

describe('Mis mesas / Todas', () => {
  it('por defecto "Todas" si solo yo tengo mesas; "Mis mesas" si hay otro mesero', () => {
    const mine = table({ status: 'OCUPADA', occupancy: occ('yo') });
    const other = table({ status: 'OCUPADA', occupancy: occ('otro') });
    expect(defaultFloorScope([mine, table({})], 'yo')).toBe('all');
    expect(defaultFloorScope([mine, other], 'yo')).toBe('mine');
  });
  it('"Mis mesas" muestra las mías y las libres', () => {
    expect(inScope(table({}), 'mine', 'yo')).toBe(true);
    expect(inScope(table({ status: 'OCUPADA', occupancy: occ('yo') }), 'mine', 'yo')).toBe(true);
    expect(inScope(table({ status: 'OCUPADA', occupancy: occ('otro') }), 'mine', 'yo')).toBe(false);
    expect(inScope(table({ status: 'BLOQUEADA' }), 'mine', 'yo')).toBe(false);
    expect(inScope(table({ status: 'BLOQUEADA' }), 'all', 'yo')).toBe(true);
  });
});

describe('búsqueda y modificadores', () => {
  it('busca sin tildes ni mayúsculas', () => {
    expect(matchesSearch('Café de olla', 'cafe')).toBe(true);
    expect(matchesSearch('Café de olla', '  ')).toBe(true);
    expect(matchesSearch('Churrasco', 'pollo')).toBe(false);
  });
  it('obligatorios primero, conservando el orden', () => {
    const g = (name: string, required: boolean, minSelect = 0) => ({ name, required, minSelect });
    expect(
      requiredFirst([g('a', false), g('b', true), g('c', false, 1), g('d', false)]).map(
        (x) => x.name,
      ),
    ).toEqual(['b', 'c', 'a', 'd']);
  });
  it('notas rápidas se agregan y se quitan', () => {
    let note = toggleNoteChip('', 'Sin cebolla');
    expect(note).toBe('Sin cebolla');
    note = toggleNoteChip(note, 'Aparte');
    expect(note).toBe('Sin cebolla, Aparte');
    expect(hasNoteChip(note, 'aparte')).toBe(true);
    expect(toggleNoteChip(note, 'Sin cebolla')).toBe('Aparte');
  });
});
