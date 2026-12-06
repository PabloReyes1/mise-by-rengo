// Folio temporal del dispositivo (Docs/09 §5): "<prefijo>-<secuencia>", ej. "M3-0005".
// Se usa cuando la ronda se envía sin conexión; el servidor asigna el definitivo y guarda ambos.
import { formatTempFolio, nextTempSeq } from '@mise/shared/domain/folios';
import { sessionStore } from '../session/index.js';
import { metaStore } from './db.js';

const SEQ = 'tempFolioSeq';

/** Siguiente folio temporal de este dispositivo; null si no está emparejado. */
export async function nextTempFolio(): Promise<string | null> {
  const prefix = sessionStore.getDevice()?.offlinePrefix;
  if (!prefix || !/^[A-Z]\d{1,2}$/.test(prefix)) return null;
  const seq = await metaStore.update<number>(SEQ, (last) => nextTempSeq(last ?? 0));
  return formatTempFolio(prefix, seq);
}
