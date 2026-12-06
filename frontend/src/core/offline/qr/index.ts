// Traspaso por QR entre dispositivos (Docs/09 §6.5): llaves de la sucursal, armar y leer QR.
import type {
  OfflineKey,
  OfflineKeysResponse,
  QrKind,
  QrPayload,
} from '@mise/shared/contracts/sync';
import { apiFetch } from '../../api/index.js';
import { metaStore } from '../db.js';
import { decodeQr, encodeQr, QrError } from './codec.js';

export {
  createQrAssembler,
  QrError,
  qrWarnings,
  type AssemblerState,
  type QrErrorCode,
} from './codec.js';

const KEYS = 'offlineKeys';

/** Pide las llaves al servidor y las guarda en el dispositivo. Sin conexión no hace nada. */
export async function refreshOfflineKeys(): Promise<void> {
  try {
    const res = await apiFetch<OfflineKeysResponse>('/sync/offline-key');
    await metaStore.set(KEYS, res.keys);
  } catch {
    // Sin conexión o sin sesión: se queda con las que tenía
  }
}

async function keys(): Promise<OfflineKey[]> {
  return (await metaStore.get<OfflineKey[]>(KEYS)) ?? [];
}

/** Textos del QR (uno por parte), firmados con la llave actual de la sucursal. */
export async function makeQrTexts(payload: QrPayload): Promise<string[]> {
  const [current] = await keys();
  if (!current) {
    throw new QrError(
      'UNKNOWN_KEY',
      'Este dispositivo todavía no tiene la llave de los QR: ábrelo una vez con conexión.',
    );
  }
  return encodeQr(payload, current);
}

/** Lee y verifica un QR ya completo (todas sus partes). */
export async function readQr(kind: QrKind, data: string): Promise<QrPayload> {
  return decodeQr(kind, data, await keys());
}

export { QrScanDialog, type QrScanDialogProps } from './QrScanDialog.js';
export { QrShowDialog, type QrShowDialogProps } from './QrShowDialog.js';
