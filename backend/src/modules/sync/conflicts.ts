// Conflictos de sincronización (Docs/09 §6.3 y §6.4). Hecho por Deniscito para Pablito (doc 17
// §3.1). Los crean otros módulos dentro de su transacción (createConflict) y el gerente los revisa
// en Administración › Conflictos. Resolver no cambia datos solo: deja escrito qué se hizo.
import type { Conflict, ConflictType } from '@mise/shared/contracts/sync';
import { AppError } from '../../core/errors.js';
import { newDbId, toApiId, toDbId } from '../../core/ids.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { type PrismaClient } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit/index.js';

type Db = PrismaClient | Prisma.TransactionClient;

export interface NewConflict {
  branchId: string;
  type: ConflictType;
  /** ids de la API (ULID) de lo que toca: billId, orderId, occupancyId… */
  entities: Record<string, string>;
  detail: Record<string, unknown>;
  deviceId?: string | null;
  /** Para no repetirlo si la misma operación llega dos veces */
  dedupeKey?: string;
}

/** Crea el conflicto (una sola vez por dedupeKey). Devuelve true si es nuevo. */
export async function createConflict(db: Db, c: NewConflict): Promise<boolean> {
  if (c.dedupeKey) {
    const existing = await db.syncConflict.findUnique({ where: { dedupeKey: c.dedupeKey } });
    if (existing) return false;
  }
  await db.syncConflict.create({
    data: {
      id: newDbId(),
      branchId: c.branchId,
      type: c.type,
      entities: c.entities,
      detail: c.detail as Prisma.InputJsonValue,
      deviceId: c.deviceId ? toDbId(c.deviceId) : null,
      dedupeKey: c.dedupeKey ?? null,
    },
  });
  return true;
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Una frase para el gerente según el tipo. */
export function conflictSummary(type: string, d: Record<string, unknown>): string {
  switch (type) {
    case 'PAGO_DUPLICADO':
      return `${str(d.where)} · ${str(d.billName)}: se cobró en caja por QR (Q${str(d.applied)}) una cuenta que ya estaba pagada.`;
    case 'DIFERENCIA_DE_PAGO':
      return `${str(d.where)} · ${str(d.billName)}: se cobraron Q${str(d.applied)} con la pre-cuenta, pero la cuenta suma Q${str(d.due)}.`;
    case 'ITEM_EN_CUENTA_PAGADA':
      return `${str(d.where)}: se agregaron ítems después de la pre-cuenta que se cobró por QR. Quedaron en "${str(d.newBillName)}" (Q${str(d.amount)}) por cobrar.`;
    case 'MESA_DOBLE':
      return `${str(d.where)} se abrió en dos dispositivos sin conexión: la segunda quedó como "${str(d.newName)}", sin mesa.`;
    case 'CORTE_DIFERENTE':
      return `${str(d.register)}: el corte hecho sin conexión esperaba Q${str(d.provisional)}, pero con todo lo que llegó el esperado es Q${str(d.server)} (contado Q${str(d.counted)}).`;
    case 'QR_SIN_ORIGEN':
      return d.kind === 'P'
        ? `Pre-cuenta ${str(d.folio)} de ${str(d.where)} recibida por QR: el celular que la hizo no la subió en 24 h.`
        : `Comanda ${str(d.folio)} de ${str(d.where)} recibida por QR en cocina: el celular que la hizo no la subió en 24 h.`;
    default:
      return type;
  }
}

export async function listConflicts(
  prisma: PrismaClient,
  branchId: string,
  status: 'ABIERTO' | 'RESUELTO',
): Promise<Conflict[]> {
  const rows = await prisma.syncConflict.findMany({
    where: { branchId, status },
    orderBy: { createdAt: status === 'ABIERTO' ? 'asc' : 'desc' },
    take: 200,
  });
  const deviceIds = [...new Set(rows.flatMap((r) => (r.deviceId ? [r.deviceId] : [])))];
  const userIds = [...new Set(rows.flatMap((r) => (r.resolvedBy ? [r.resolvedBy] : [])))];
  const [devices, users] = await Promise.all([
    prisma.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }),
  ]);
  const deviceName = new Map(devices.map((d) => [d.id, d.name]));
  const userName = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => {
    const detail = (r.detail ?? {}) as Record<string, unknown>;
    return {
      id: toApiId(r.id),
      type: r.type as Conflict['type'],
      status: r.status as Conflict['status'],
      summary: conflictSummary(r.type, detail),
      entities: (r.entities ?? {}) as Record<string, string>,
      detail,
      deviceName: r.deviceId ? (deviceName.get(r.deviceId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      resolution: r.resolution as Conflict['resolution'],
      note: r.note,
      resolvedByName: r.resolvedBy ? (userName.get(r.resolvedBy) ?? null) : null,
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
    };
  });
}

export function countOpenConflicts(prisma: PrismaClient, branchId: string): Promise<number> {
  return prisma.syncConflict.count({ where: { branchId, status: 'ABIERTO' } });
}

export async function resolveConflict(
  prisma: PrismaClient,
  branchId: string,
  id: string,
  input: { resolution: 'ACEPTADO' | 'DESCARTADO'; note: string },
  actor: { userId: string; deviceId: string; ip: string },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.syncConflict.findUnique({ where: { id: toDbId(id) } });
    if (!row || row.branchId !== branchId)
      throw new AppError('NOT_FOUND', 'El conflicto no existe');
    if (row.status === 'RESUELTO') throw new AppError('VALIDATION_ERROR', 'Ya está resuelto');
    await tx.syncConflict.update({
      where: { id: row.id },
      data: {
        status: 'RESUELTO',
        resolution: input.resolution,
        note: input.note,
        resolvedBy: toDbId(actor.userId),
        resolvedAt: new Date(),
      },
    });
    // Toda resolución queda en la bitácora (Docs/09 §6.4)
    await recordAudit(tx, {
      action: 'sync.conflict_resolved',
      entity: 'sync_conflict',
      entityId: id,
      userId: toDbId(actor.userId),
      deviceId: toDbId(actor.deviceId),
      branchId,
      ip: actor.ip,
      after: { type: row.type, resolution: input.resolution, note: input.note },
    });
  });
}
