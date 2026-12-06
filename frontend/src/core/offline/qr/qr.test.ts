import type { QrComanda } from '@mise/shared/contracts/sync';
import { newId } from '@mise/shared/domain/ids';
import { describe, expect, it } from 'vitest';
import { base45Decode, base45Encode } from './base45.js';
import {
  createQrAssembler,
  decodeQr,
  encodeQr,
  QR_PART_CHARS,
  QrError,
  qrWarnings,
} from './codec.js';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe('base45 (RFC 9285)', () => {
  it.each([
    ['AB', 'BB8'],
    ['Hello!!', '%69 VD92EX0'],
    ['base-45', 'UJCLQE7W581'],
    ['ietf!', 'QED8WEX0'],
  ])('%s ↔ %s', (plain, coded) => {
    expect(base45Encode(enc(plain))).toBe(coded);
    expect(dec(base45Decode(coded))).toBe(plain);
  });
  it('rechaza texto inválido', () => {
    expect(() => base45Decode('GGW')).toThrow();
    expect(() => base45Decode('a')).toThrow();
  });
});

const key = { version: 3, key: btoa('k'.repeat(32)) };
const otherKey = { version: 3, key: btoa('x'.repeat(32)) };

function comanda(lines: number): QrComanda {
  return {
    kind: 'K',
    branchId: newId(),
    deviceId: newId(),
    createdAt: new Date().toISOString(),
    order: {
      id: newId(),
      occupancyId: newId(),
      roundNumber: 2,
      tempFolio: 'M3-0005',
      table: '5 · Salón',
      customerName: null,
      waiterName: 'Ana López',
      guests: 4,
      sentAt: new Date().toISOString(),
      items: Array.from({ length: lines }, (_, i) => ({
        id: newId(),
        quantity: 1 + (i % 3),
        name: `Hamburguesa de la casa ${i}`,
        modifiers: ['Término medio', 'Sin cebolla'],
        components: [],
        note: i % 4 === 0 ? 'Alérgico al maní' : null,
      })),
    },
  };
}

function readAll(parts: string[]) {
  const a = createQrAssembler();
  let state = a.add(parts[0]!);
  for (const p of parts.slice(1)) state = a.add(p);
  if (state.status !== 'complete') throw new Error('incompleto');
  return state;
}

describe('QR de traspaso', () => {
  it('ida y vuelta en un solo QR con un pedido normal (10 líneas)', async () => {
    const payload = comanda(10);
    const parts = await encodeQr(payload, key);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.length).toBeLessThan(QR_PART_CHARS);
    const state = readAll(parts);
    expect(await decodeQr(state.kind, state.data, [key])).toEqual(payload);
  });

  it('un pedido grande va en varias partes y se junta en cualquier orden', async () => {
    const payload = comanda(100);
    // ids aleatorios no se comprimen: 100 líneas no caben en un QR
    const parts = await encodeQr(payload, key);
    expect(parts.length).toBeGreaterThan(1);
    const a = createQrAssembler();
    const reversed = [...parts].reverse();
    let state = a.add(reversed[0]!);
    expect(state).toMatchObject({ status: 'partial', have: 1, total: parts.length });
    state = a.add(reversed[0]!); // repetida: no cuenta
    expect(state).toMatchObject({ status: 'partial', have: 1 });
    for (const p of reversed.slice(1)) state = a.add(p);
    expect(state.status).toBe('complete');
    if (state.status === 'complete') {
      expect(await decodeQr('K', state.data, [key])).toEqual(payload);
    }
  });

  it('rechaza un QR firmado con otra llave o alterado', async () => {
    const parts = await encodeQr(comanda(3), otherKey);
    const state = readAll(parts);
    await expect(decodeQr('K', state.data, [key])).rejects.toMatchObject({ code: 'SIGNATURE' });
    await expect(decodeQr('K', state.data, [{ ...key, version: 9 }])).rejects.toMatchObject({
      code: 'UNKNOWN_KEY',
    });
    const good = readAll(await encodeQr(comanda(3), key));
    const tampered = good.data.slice(0, -2) + (good.data.endsWith('00') ? '11' : '00');
    await expect(decodeQr('K', tampered, [key])).rejects.toBeInstanceOf(QrError);
  });

  it('rechaza un QR de otro tipo y textos que no son de Mise', async () => {
    const state = readAll(await encodeQr(comanda(2), key));
    await expect(decodeQr('P', state.data, [key])).rejects.toMatchObject({ code: 'CONTENT' });
    expect(() => createQrAssembler().add('https://example.com')).toThrow(QrError);
  });

  it('avisa si es de hace más de 12 h', () => {
    const p = comanda(1);
    const now = Date.parse(p.createdAt) + 13 * 3_600_000;
    expect(qrWarnings(p, { branchId: p.branchId, now })).toEqual([
      'Este código se hizo hace más de 12 horas.',
    ]);
    expect(qrWarnings(p, { branchId: p.branchId, now: Date.parse(p.createdAt) })).toEqual([]);
  });
});
