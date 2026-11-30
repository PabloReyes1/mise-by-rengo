// Base local del dispositivo en IndexedDB (Docs/09 §3.1). Dueño: Pablito.
// Almacenes: `outbox` (H1) y `drafts` (H2: borradores de pedido, RF-066). Los demás (menú, mesas,
// ocupaciones, folios, ...) se agregan con su versión de la base cuando lleguen (H4).
import { Dexie, type EntityTable } from 'dexie';
import type { OutboxOp, OutboxStore } from './outbox.js';

/** Borrador guardado en el dispositivo; `key` lo elige el módulo (ej. 'order:<ocupación>'). */
export interface DraftRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

/** Valores sueltos del dispositivo: secuencia de folios temporales, llaves de los QR. */
export interface MetaRecord {
  key: string;
  value: unknown;
}

/**
 * Copia recibida por QR de otro dispositivo (Docs/09 §6.5): `id` es el del pedido o la cuenta.
 * `local` guarda lo que este dispositivo hizo con ella mientras el original no llega.
 */
export interface QrCopyRecord {
  id: string;
  kind: 'K' | 'P';
  payload: unknown;
  receivedAt: number;
  local: Record<string, unknown>;
}

class MiseDb extends Dexie {
  outbox!: EntityTable<OutboxOp, 'seq'>;
  drafts!: EntityTable<DraftRecord, 'key'>;
  meta!: EntityTable<MetaRecord, 'key'>;
  qrCopies!: EntityTable<QrCopyRecord, 'id'>;

  constructor() {
    super('mise');
    this.version(1).stores({
      // ++seq: autoincremental = orden del dispositivo; índices para buscar por estado y entidad
      outbox: '++seq, status, entityId, &idempotencyKey',
    });
    // v2 (H2): borradores de pedido; BORRADOR nunca viaja al servidor (Docs/05 §5.4)
    this.version(2).stores({ drafts: 'key' });
    // v3 (H4): folio temporal, llaves de los QR y copias recibidas por QR (Docs/09 §5 y §6.5)
    this.version(3).stores({ meta: 'key', qrCopies: 'id, kind' });
  }
}

let db: MiseDb | null = null;

function getDb(): MiseDb {
  db ??= new MiseDb();
  return db;
}

/** Pide al navegador no borrar los datos locales (Docs/09 §3.1). */
export function requestPersistentStorage(): void {
  void navigator.storage?.persist?.().catch(() => undefined);
}

export function dexieStore(): OutboxStore {
  return {
    async add(op) {
      return getDb().outbox.add(op);
    },
    list: () => getDb().outbox.orderBy('seq').toArray(),
    async update(seq, patch) {
      await getDb().outbox.update(seq, patch);
    },
    async remove(seq) {
      await getDb().outbox.delete(seq);
    },
  };
}

/** Borradores: lo que el mesero arma antes de enviar. Si falla IndexedDB, se sigue en memoria. */
export const draftStore = {
  async get<T>(key: string): Promise<T | undefined> {
    try {
      return (await getDb().drafts.get(key))?.value as T | undefined;
    } catch {
      return undefined;
    }
  },
  async set(key: string, value: unknown): Promise<void> {
    try {
      await getDb().drafts.put({ key, value, updatedAt: Date.now() });
    } catch {
      // Sin IndexedDB (modo privado): el borrador vive solo mientras la pantalla esté abierta
    }
  },
  async remove(key: string): Promise<void> {
    try {
      await getDb().drafts.delete(key);
    } catch {
      // igual que arriba
    }
  },
};

// ---------------------------------------------------------------------------
// H4: valores del dispositivo y copias por QR. Si IndexedDB falla, se sigue en memoria.
// ---------------------------------------------------------------------------

const memoryMeta = new Map<string, unknown>();
const memoryCopies = new Map<string, QrCopyRecord>();

export const metaStore = {
  async get<T>(key: string): Promise<T | undefined> {
    try {
      return (await getDb().meta.get(key))?.value as T | undefined;
    } catch {
      return memoryMeta.get(key) as T | undefined;
    }
  },
  async set(key: string, value: unknown): Promise<void> {
    memoryMeta.set(key, value);
    try {
      await getDb().meta.put({ key, value });
    } catch {
      // solo en memoria
    }
  },
  /** Lee y reemplaza en una sola transacción (para la secuencia de folios). */
  async update<T>(key: string, fn: (old: T | undefined) => T): Promise<T> {
    try {
      const db = getDb();
      return await db.transaction('rw', db.meta, async () => {
        const next = fn((await db.meta.get(key))?.value as T | undefined);
        await db.meta.put({ key, value: next });
        memoryMeta.set(key, next);
        return next;
      });
    } catch {
      const next = fn(memoryMeta.get(key) as T | undefined);
      memoryMeta.set(key, next);
      return next;
    }
  },
};

export const qrCopyStore = {
  async put(record: QrCopyRecord): Promise<void> {
    memoryCopies.set(record.id, record);
    try {
      await getDb().qrCopies.put(record);
    } catch {
      // solo en memoria
    }
  },
  async list(kind: QrCopyRecord['kind']): Promise<QrCopyRecord[]> {
    try {
      return await getDb().qrCopies.where('kind').equals(kind).toArray();
    } catch {
      return [...memoryCopies.values()].filter((c) => c.kind === kind);
    }
  },
  async get(id: string): Promise<QrCopyRecord | undefined> {
    try {
      return await getDb().qrCopies.get(id);
    } catch {
      return memoryCopies.get(id);
    }
  },
  async remove(id: string): Promise<void> {
    memoryCopies.delete(id);
    try {
      await getDb().qrCopies.delete(id);
    } catch {
      // solo en memoria
    }
  },
};
