// Formato del QR de traspaso entre dispositivos (Docs/09 §6.5).
//
//   MISE1:<tipo>:<grupo>:<parte>/<total>:<datos>
//
// <datos> de todas las partes, juntos: base45( versión de la llave (1 byte) + firma (8 bytes) +
// deflate-raw(JSON) ). La firma es HMAC-SHA-256 con la llave de la sucursal: un QR que no viene de
// un dispositivo emparejado se rechaza. Todo el texto cabe en el modo alfanumérico del QR.
import {
  qrPayloadSchema,
  type OfflineKey,
  type QrKind,
  type QrPayload,
} from '@mise/shared/contracts/sync';
import { base45Decode, base45Encode } from './base45.js';

export const QR_PREFIX = 'MISE1';
/** Caracteres de datos por QR: ~versión 20 con corrección M, legible en pantalla y en 80 mm */
export const QR_PART_CHARS = 900;
const MAX_PARTS = 9;
const SIG_BYTES = 8;
const PART_RE = /^MISE1:([KP]):([0-9A-Z]{4}):([1-9])\/([1-9]):([0-9A-Z $%*+\-./:]+)$/;

export type QrErrorCode = 'FORMAT' | 'UNKNOWN_KEY' | 'SIGNATURE' | 'CONTENT' | 'TOO_BIG';

export class QrError extends Error {
  constructor(
    readonly code: QrErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'QrError';
  }
}

const MESSAGES: Record<QrErrorCode, string> = {
  FORMAT: 'Este código no es de Mise.',
  UNKNOWN_KEY:
    'Este código es de otra sucursal o de una llave vieja. Actualiza este dispositivo con conexión.',
  SIGNATURE: 'Este código no es de un dispositivo de la sucursal.',
  CONTENT: 'El código está dañado o es de otra versión de Mise.',
  TOO_BIG: 'El pedido es demasiado grande para pasarlo por QR.',
};
const fail = (code: QrErrorCode): never => {
  throw new QrError(code, MESSAGES[code]);
};

// ---------------------------------------------------------------------------

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
  const out = new Response(source.pipeThrough(stream as TransformStream<Uint8Array, Uint8Array>));
  return new Uint8Array(await out.arrayBuffer());
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(key: OfflineKey): Promise<CryptoKey> {
  let k = keyCache.get(key.key);
  if (!k) {
    const raw = Uint8Array.from(atob(key.key), (c) => c.charCodeAt(0));
    k = crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(key.key, k);
  }
  return k;
}

async function sign(key: OfflineKey, data: Uint8Array): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(key), data as BufferSource);
  return new Uint8Array(sig).slice(0, SIG_BYTES);
}

function groupId(): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const r = crypto.getRandomValues(new Uint8Array(4));
  return [...r].map((b) => chars[b % chars.length]).join('');
}

/** Arma el o los textos de QR (uno por parte) con la llave actual de la sucursal. */
export async function encodeQr(payload: QrPayload, key: OfflineKey): Promise<string[]> {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = await pipeThrough(json, new CompressionStream('deflate-raw'));
  const sig = await sign(key, compressed);
  const body = new Uint8Array(1 + SIG_BYTES + compressed.length);
  body[0] = key.version;
  body.set(sig, 1);
  body.set(compressed, 1 + SIG_BYTES);
  const text = base45Encode(body);
  const total = Math.ceil(text.length / QR_PART_CHARS);
  if (total > MAX_PARTS) fail('TOO_BIG');
  const gid = groupId();
  return Array.from(
    { length: total },
    (_, i) =>
      `${QR_PREFIX}:${payload.kind}:${gid}:${i + 1}/${total}:${text.slice(i * QR_PART_CHARS, (i + 1) * QR_PART_CHARS)}`,
  );
}

/** Lee y verifica los datos ya juntos de todas las partes. */
export async function decodeQr(
  kind: QrKind,
  data: string,
  keys: readonly OfflineKey[],
): Promise<QrPayload> {
  let body: Uint8Array;
  try {
    body = base45Decode(data);
  } catch {
    return fail('FORMAT');
  }
  if (body.length <= 1 + SIG_BYTES) fail('FORMAT');
  const key = keys.find((k) => k.version === body[0]);
  if (!key) return fail('UNKNOWN_KEY');
  const compressed = body.slice(1 + SIG_BYTES);
  const expected = await sign(key, compressed);
  const given = body.slice(1, 1 + SIG_BYTES);
  if (expected.some((b, i) => b !== given[i])) fail('SIGNATURE');
  try {
    const json = await pipeThrough(compressed, new DecompressionStream('deflate-raw'));
    const payload = qrPayloadSchema.parse(JSON.parse(new TextDecoder().decode(json)));
    if (payload.kind !== kind) fail('CONTENT');
    return payload;
  } catch (error) {
    if (error instanceof QrError) throw error;
    return fail('CONTENT');
  }
}

export type AssemblerState =
  | { status: 'partial'; kind: QrKind; have: number; total: number }
  | { status: 'complete'; kind: QrKind; data: string };

/**
 * Junta las partes que va leyendo la cámara o el lector, en cualquier orden. Si aparece una parte
 * de otro QR, empieza de nuevo con ese. Una parte repetida no cuenta dos veces.
 */
export function createQrAssembler() {
  let group = '';
  let kind: QrKind = 'K';
  let parts: (string | undefined)[] = [];
  return {
    add(text: string): AssemblerState {
      const m = PART_RE.exec(text.trim());
      if (!m) return fail('FORMAT');
      const [, k, gid, n, total, data] = m as unknown as [
        string,
        QrKind,
        string,
        string,
        string,
        string,
      ];
      if (Number(n) > Number(total)) fail('FORMAT');
      if (gid !== group || parts.length !== Number(total)) {
        group = gid;
        kind = k;
        parts = Array.from({ length: Number(total) });
      }
      parts[Number(n) - 1] = data;
      const have = parts.filter(Boolean).length;
      if (have < parts.length) return { status: 'partial', kind, have, total: parts.length };
      const joined = parts.join('');
      group = '';
      parts = [];
      return { status: 'complete', kind, data: joined };
    },
  };
}

/** Avisos antes de aceptar una copia: otra sucursal o hecha hace más de 12 h (Docs/09 §6.5). */
export function qrWarnings(payload: QrPayload, ctx: { branchId: string; now: number }): string[] {
  const warnings: string[] = [];
  if (payload.branchId !== ctx.branchId) warnings.push('Este código es de otra sucursal.');
  const age = ctx.now - Date.parse(payload.createdAt);
  if (age > 12 * 3_600_000) warnings.push('Este código se hizo hace más de 12 horas.');
  return warnings;
}
