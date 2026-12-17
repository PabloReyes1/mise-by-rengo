// Cobro y cierre de mesa (Docs/05 pasos 11 y 12, Docs/05 §4, Docs/08 §2.7). H3 #19.
// Dueño: Pablito; reasignado a Deniscito (doc 17 §3.1).
// - Pagos mixtos: la suma de lo aplicado tiene que ser exactamente total + propina.
// - Solo el efectivo da cambio (tendered − amount) y va al turno abierto de la caja: la que cobra o,
//   si cobra el mesero, la principal de la sucursal (PA-052).
// - Repetir el cobro con los mismos ids de pago devuelve el mismo recibo (idempotente).
// - Si todas las cuentas de la mesa quedan pagadas, la mesa se cierra y se libera.
import type { PayBillRequest, PaymentMethod, Receipt } from '@mise/shared/contracts/billing';
import { AppError } from '../../core/errors.js';
import { nextFolio } from '../../core/folio.js';
import { newDbId, toApiId, toDbId } from '../../core/ids.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit/index.js';
import { offlineClosedShiftFor, recalcOfflineShift } from '../cash/index.js';
import { createConflict } from '../sync/index.js';
import type { Actor } from '../floor/index.js';
import { itemInclude, operableOccupancy, toBill, toItem } from './billing.service.js';
import { recomputeBills } from './totals.js';
import { assertModule } from '../config/index.js';
import { createBillInvoice, parseReceiver, type FelRuntime, type Receiver } from '../fel/index.js';

type Tx = Prisma.TransactionClient;
const D = Prisma.Decimal;
const money = (d: Prisma.Decimal) => d.toFixed(2);

export async function listPaymentMethods(prisma: PrismaClient): Promise<PaymentMethod[]> {
  const rows = await prisma.paymentMethod.findMany({
    where: { active: true },
    orderBy: [{ sort: 'asc' }, { name: 'asc' }],
  });
  return rows.map((m) => ({
    id: toApiId(m.id),
    name: m.name,
    kind: m.kind as PaymentMethod['kind'],
    givesChange: m.givesChange,
    requiresReference: m.requiresReference,
  }));
}

/** Recibo de una cuenta ya pagada (para la respuesta y para reimprimir). */
async function receiptOf(tx: Tx, billId: string, occupancyClosed: boolean): Promise<Receipt> {
  const bill = await tx.bill.findUniqueOrThrow({ where: { id: billId } });
  const [items, payments, methods] = await Promise.all([
    tx.orderItem.findMany({
      where: { billId, status: { not: 'CANCELADO' } },
      orderBy: { id: 'asc' },
      include: itemInclude,
    }),
    tx.payment.findMany({ where: { billId, status: 'APLICADO' }, orderBy: { createdAt: 'asc' } }),
    tx.paymentMethod.findMany(),
  ]);
  const method = new Map(methods.map((m) => [m.id, m]));
  const cashier = bill.paidBy
    ? await tx.user.findUnique({ where: { id: bill.paidBy }, select: { fullName: true } })
    : null;
  const totalPaid = payments.reduce((t, p) => t.plus(p.amount), new D(0));
  const change = payments.reduce((t, p) => t.plus(p.changeGiven), new D(0));
  return {
    bill: toBill(bill),
    items: items.map(toItem),
    payments: payments.map((p) => ({
      id: toApiId(p.id),
      methodName: method.get(p.methodId)?.name ?? '',
      kind: (method.get(p.methodId)?.kind ?? 'OTHER') as PaymentMethod['kind'],
      amount: money(p.amount),
      tendered: p.tendered ? money(p.tendered) : null,
      change: money(p.changeGiven),
      reference: p.reference,
    })),
    totalPaid: money(totalPaid),
    change: money(change),
    paidAt: (bill.paidAt ?? new Date()).toISOString(),
    receivedByName: cashier?.fullName ?? '',
    occupancyClosed,
  };
}

/** Turno abierto que recibe el efectivo: el de la caja que cobra o el de la principal (PA-052). */
async function cashShift(tx: Tx, branchId: string, cashRegisterId: string | undefined) {
  const register = cashRegisterId
    ? await tx.cashRegister.findFirst({
        where: { id: toDbId(cashRegisterId), branchId, active: true },
      })
    : await tx.cashRegister.findFirst({ where: { branchId, isMain: true, active: true } });
  if (!register) throw new AppError('VALIDATION_ERROR', 'No hay una caja para recibir el efectivo');
  const shift = await tx.shift.findFirst({
    where: { cashRegisterId: register.id, status: 'ABIERTO' },
  });
  if (!shift)
    throw new AppError(
      'VALIDATION_ERROR',
      `${register.name} no tiene turno abierto: no se puede cobrar en efectivo (sí con otros métodos)`,
    );
  return { register, shift };
}

/**
 * Turno del efectivo de una pre-cuenta cobrada por QR (Docs/09 §6.5): el abierto de la caja o, si
 * la caja ya hizo su corte sin conexión después de cobrarla, ese turno (el efectivo está en él).
 */
async function qrCashShift(tx: Tx, branchId: string, cashRegisterId: string | undefined) {
  try {
    return await cashShift(tx, branchId, cashRegisterId);
  } catch (error) {
    if (!cashRegisterId) throw error;
    const register = await tx.cashRegister.findFirst({
      where: { id: toDbId(cashRegisterId), branchId },
    });
    const closed = register ? await offlineClosedShiftFor(tx, register.id) : null;
    if (!register || !closed) throw error;
    const shift = await tx.shift.findUniqueOrThrow({ where: { id: closed.id } });
    return { register, shift };
  }
}

/**
 * Caja a la que se anota un cobro sin efectivo (tarjeta, transferencia): la que cobra o, si el
 * cobro viene del celular del mesero, la principal, con su turno si está abierto. Así sale en
 * "Ventas por método" del corte de esa caja (SC-59). Si no hay caja, el cobro sigue sin caja.
 */
async function nonCashRegister(tx: Tx, branchId: string, cashRegisterId: string | undefined) {
  const register = await tx.cashRegister.findFirst({
    where: cashRegisterId
      ? { id: toDbId(cashRegisterId), branchId, active: true }
      : { branchId, isMain: true, active: true },
  });
  if (!register) return null;
  const shift = await tx.shift.findFirst({
    where: { cashRegisterId: register.id, status: 'ABIERTO' },
  });
  return { register, shift };
}

/** Cierra la ocupación si todas sus cuentas con ítems están pagadas (Docs/05 paso 12). */
async function closeIfPaid(tx: Tx, occupancyId: string, now: Date): Promise<boolean> {
  const bills = await tx.bill.findMany({
    where: { occupancyId, status: { not: 'ELIMINADA' } },
    include: { items: { where: { status: { not: 'CANCELADO' } }, select: { id: true } } },
  });
  const withItems = bills.filter((b) => b.items.length > 0);
  if (withItems.some((b) => b.status !== 'PAGADA')) return false;
  // Las cuentas vacías se eliminan al cerrar
  const empty = bills.filter((b) => b.items.length === 0 && b.status !== 'PAGADA').map((b) => b.id);
  if (empty.length)
    await tx.bill.updateMany({ where: { id: { in: empty } }, data: { status: 'ELIMINADA' } });
  await tx.occupancy.update({
    where: { id: occupancyId },
    data: { status: 'CERRADA', closedAt: now, version: { increment: 1 } },
  });
  // La mesa y las que se le unieron quedan libres
  await tx.diningTable.updateMany({
    where: { currentOccupancyId: occupancyId },
    data: { status: 'LIBRE', currentOccupancyId: null, version: { increment: 1 } },
  });
  const merged = await tx.occupancy.findMany({
    where: { mergedIntoId: occupancyId },
    select: { id: true },
  });
  if (merged.length)
    await tx.diningTable.updateMany({
      where: { currentOccupancyId: { in: merged.map((m) => m.id) } },
      data: { status: 'LIBRE', currentOccupancyId: null, version: { increment: 1 } },
    });
  return true;
}

/** "Mesa 5" o "Para llevar" para los conflictos. */
async function placeName(
  tx: Tx,
  occupancy: { tableId: string | null; customerName: string | null; paperNumber: number | null },
): Promise<string> {
  // Captura de papel: "Mesa 4 · papel Nº 12"
  if (occupancy.paperNumber !== null && occupancy.customerName) return occupancy.customerName;
  if (!occupancy.tableId) return 'Para llevar';
  const table = await tx.diningTable.findUnique({
    where: { id: occupancy.tableId },
    select: { name: true },
  });
  return `Mesa ${table?.name ?? '?'}`;
}

/**
 * Los ítems de la cuenta que no venían en la pre-cuenta cobrada por QR se pasan a una cuenta
 * nueva "Pendiente — conflicto" (Docs/09 §6.2 y §6.3, ITEM_EN_CUENTA_PAGADA).
 */
async function moveItemsAddedAfterQr(
  tx: Tx,
  branchId: string,
  bill: { id: string; occupancyId: string; ownerDeviceId: string; name: string },
  itemIds: string[],
  where: string,
  actor: Actor,
): Promise<void> {
  const inQr = new Set(itemIds.map(toDbId));
  // Los ítems de la pre-cuenta tienen que haber llegado (el celular del mesero ya subió lo suyo);
  // si no, cobrar cerraría la cuenta sin ellos
  const arrived = await tx.orderItem.count({ where: { id: { in: [...inQr] } } });
  if (arrived < inQr.size)
    throw new AppError(
      'QR_ITEMS_PENDING',
      'La pre-cuenta tiene ítems que todavía no llegan del celular del mesero',
      { missing: inQr.size - arrived },
    );
  const later = (
    await tx.orderItem.findMany({
      where: { billId: bill.id, status: { not: 'CANCELADO' } },
      select: { id: true, lineTotal: true },
    })
  ).filter((i) => !inQr.has(i.id));
  if (later.length === 0) return;
  const newBillId = newDbId();
  const name = 'Pendiente — conflicto';
  await tx.bill.create({
    data: {
      id: newBillId,
      occupancyId: bill.occupancyId,
      name,
      ownerDeviceId: bill.ownerDeviceId,
      createdDeviceId: toDbId(actor.deviceId),
    },
  });
  await tx.orderItem.updateMany({
    where: { id: { in: later.map((i) => i.id) } },
    data: { billId: newBillId, version: { increment: 1 } },
  });
  await recomputeBills(tx, [newBillId]);
  const amount = later.reduce((t, i) => t.plus(i.lineTotal), new D(0));
  await createConflict(tx, {
    branchId,
    type: 'ITEM_EN_CUENTA_PAGADA',
    entities: {
      billId: toApiId(bill.id),
      newBillId: toApiId(newBillId),
      occupancyId: toApiId(bill.occupancyId),
    },
    detail: {
      where,
      billName: bill.name,
      newBillName: name,
      amount: money(amount),
      items: later.length,
    },
    deviceId: actor.deviceId,
    dedupeKey: `later:${toApiId(bill.id)}`,
  });
}

/** POST /api/bills/:id/pay (payment.register). */
export async function payBill(
  prisma: PrismaClient,
  branchId: string,
  billId: string,
  input: PayBillRequest,
  actor: Actor,
  /** FEL (Docs/22): sin él no se puede pedir factura */
  fel?: FelRuntime,
): Promise<{
  receipt: Receipt;
  created: boolean;
  occupancyId: string;
  /** Factura PENDING creada con el cobro: la ruta la certifica después del commit */
  invoiceId?: string;
}> {
  const id = toDbId(billId);
  return prisma.$transaction(async (tx) => {
    const bill = await tx.bill.findUnique({ where: { id } });
    if (!bill) throw new AppError('NOT_FOUND', 'La cuenta no existe');
    const occupancy = await operableOccupancy(tx, branchId, bill.occupancyId, actor);

    // Reenvío del mismo cobro (outbox): mismo recibo, sin duplicar
    const firstId = toDbId(input.payments[0]!.id);
    const qr = input.fromQr;
    const where = await placeName(tx, occupancy);
    if (bill.status === 'PAGADA') {
      if (await tx.payment.findUnique({ where: { id: firstId } }))
        return {
          receipt: await receiptOf(tx, id, occupancy.status === 'CERRADA'),
          created: false,
          occupancyId: toApiId(occupancy.id),
        };
      if (!qr) throw new AppError('BILL_PAID', `${bill.name} ya está pagada`, { billId });
      // La caja cobró por QR una cuenta que otro ya cobró: el dinero queda en el conflicto
      await createConflict(tx, {
        branchId,
        type: 'PAGO_DUPLICADO',
        entities: { billId, occupancyId: toApiId(occupancy.id) },
        detail: {
          where,
          billName: bill.name,
          applied: money(input.payments.reduce((t, p) => t.plus(p.amount), new D(0))),
          payments: input.payments,
          tip: input.tipAmount,
        },
        deviceId: actor.deviceId,
        dedupeKey: `pay:${input.payments[0]!.id}`,
      });
      return {
        receipt: await receiptOf(tx, id, occupancy.status === 'CERRADA'),
        created: false,
        occupancyId: toApiId(occupancy.id),
      };
    }
    if (bill.status === 'ELIMINADA')
      throw new AppError('VALIDATION_ERROR', 'La cuenta fue eliminada');
    if (!qr && bill.version !== input.version)
      throw new AppError('STALE_VERSION', 'La cuenta cambió; vuelve a cargarla', {
        currentVersion: bill.version,
      });

    // Pre-cuenta por QR: lo que se agregó después se pasa a otra cuenta por cobrar (Docs/09 §6.2)
    if (qr) await moveItemsAddedAfterQr(tx, branchId, bill, qr.itemIds, where, actor);

    await recomputeBills(tx, [id]);
    const fresh = await tx.bill.findUniqueOrThrow({ where: { id } });
    if (fresh.total.lte(0) && !qr)
      throw new AppError('VALIDATION_ERROR', 'La cuenta no tiene nada que cobrar');

    const settings = await tx.clientSettings.findFirst();
    const tip = new D(input.tipAmount);
    if (tip.gt(0) && !settings?.tipsEnabled)
      throw new AppError('VALIDATION_ERROR', 'Este restaurante no registra propinas');
    const due = fresh.total.plus(tip);

    // Métodos y reglas de cada pago (Docs/05 paso 11)
    const methods = new Map(
      (await tx.paymentMethod.findMany({ where: { active: true } })).map((m) => [toApiId(m.id), m]),
    );
    let applied = new D(0);
    let needsCash = false;
    for (const p of input.payments) {
      const m = methods.get(p.methodId);
      if (!m) throw new AppError('VALIDATION_ERROR', 'Algún método de pago no está activo');
      if (new D(p.amount).lte(0))
        throw new AppError('VALIDATION_ERROR', 'Cada pago tiene que ser mayor que cero');
      if (m.requiresReference && !p.reference)
        throw new AppError('VALIDATION_ERROR', `${m.name} pide referencia`);
      if (p.tendered !== undefined) {
        if (!m.givesChange) throw new AppError('VALIDATION_ERROR', `${m.name} no da cambio`);
        if (new D(p.tendered).lt(p.amount))
          throw new AppError('VALIDATION_ERROR', 'El efectivo entregado no alcanza');
      }
      if (m.kind === 'CASH') needsCash = true;
      applied = applied.plus(p.amount);
    }
    if (!applied.eq(due) && qr) {
      // Con la pre-cuenta se cobró otra cosa (se canceló algo, cambió un descuento): se registra el
      // cobro como se hizo y el gerente lo revisa
      await createConflict(tx, {
        branchId,
        type: 'DIFERENCIA_DE_PAGO',
        entities: { billId, occupancyId: toApiId(occupancy.id) },
        detail: {
          where,
          billName: bill.name,
          due: money(due),
          applied: money(applied),
          precuentaTotal: qr.total,
        },
        deviceId: actor.deviceId,
        dedupeKey: `diff:${input.payments[0]!.id}`,
      });
    } else if (!applied.eq(due)) {
      const diff = due.minus(applied);
      throw new AppError(
        'VALIDATION_ERROR',
        diff.gt(0) ? `Faltan ${money(diff)} por cobrar` : `Se cobró ${money(diff.abs())} de más`,
        { due: money(due), applied: money(applied) },
      );
    }

    // Factura FEL (Docs/22 §5.1): el plan tiene que traerla y el receptor tiene que ser válido.
    // Si el dispositivo cobró sin internet ya imprimió el documento en contingencia: un receptor
    // inválido no frena el cobro, la factura queda FAILED para corregirla en Facturas
    const wantsInvoice = input.invoice;
    let receiver: Receiver | null = null;
    let receiverError: string | undefined;
    if (wantsInvoice) {
      if (!fel) throw new AppError('MODULE_DISABLED', 'La facturación no está disponible');
      await assertModule(tx, 'fel');
      try {
        receiver = parseReceiver(fel, wantsInvoice, fresh.total);
      } catch (err) {
        if (!wantsInvoice.contingency) throw err;
        receiverError = (err as Error).message;
      }
    }

    const cash = needsCash
      ? qr
        ? await qrCashShift(tx, branchId, input.cashRegisterId)
        : await cashShift(tx, branchId, input.cashRegisterId)
      : null;
    const register = cash ?? (await nonCashRegister(tx, branchId, input.cashRegisterId));
    const now = new Date();
    for (const p of input.payments) {
      const m = methods.get(p.methodId)!;
      const isCash = m.kind === 'CASH';
      await tx.payment.create({
        data: {
          id: toDbId(p.id),
          billId: id,
          methodId: m.id,
          amount: new D(p.amount),
          tendered: p.tendered !== undefined ? new D(p.tendered) : null,
          changeGiven: p.tendered !== undefined ? new D(p.tendered).minus(p.amount) : new D(0),
          reference: p.reference || null,
          shiftId: isCash ? cash!.shift.id : null,
          receivedBy: toDbId(actor.userId),
          createdDeviceId: toDbId(actor.deviceId),
        },
      });
    }
    await tx.bill.update({
      where: { id },
      data: {
        status: 'PAGADA',
        folio: await nextFolio(tx, branchId, 'BILL'),
        tipAmount: tip,
        // total incluye la propina (Docs/07 §4.4; ventas netas = total − propina, Docs/12 §1)
        total: due,
        tipPct:
          fresh.total.gt(0) && tip.gt(0)
            ? tip.times(100).dividedBy(fresh.total).toDecimalPlaces(2)
            : null,
        // Captura de contingencia (Docs/09 §10.2): la venta cuenta en el día y la hora del papel; el
        // efectivo va al turno abierto de la caja que la captura
        paidAt: occupancy.paperAt ?? now,
        paidBy: toDbId(actor.userId),
        cashRegisterId: register?.register.id ?? null,
        shiftId: register?.shift?.id ?? null,
        customerNit: receiver?.id ?? (input.customerNit || 'CF'),
        customerTaxName: receiver ? receiver.name : input.customerTaxName || null,
        requiresInvoice: !!wantsInvoice,
        version: { increment: 1 },
      },
    });
    const paid = await tx.bill.findUniqueOrThrow({ where: { id } });
    const invoiceId =
      wantsInvoice && fel
        ? await createBillInvoice(tx, fel, {
            billId: id,
            branchId,
            folio: paid.folio!,
            receiver,
            receiverError,
            email: wantsInvoice.email,
            total: fresh.total,
            issuedAt: wantsInvoice.contingency
              ? new Date(wantsInvoice.contingency.issuedAt)
              : (paid.paidAt ?? now),
            accessNumber: wantsInvoice.contingency?.accessNumber,
            userId: toDbId(actor.userId),
          })
        : undefined;
    // Efectivo de un cobro por QR anotado en un turno ya cerrado sin conexión: se recalcula el corte
    if (cash?.shift.status === 'CERRADO') await recalcOfflineShift(tx, cash.shift.id);
    await recordAudit(tx, {
      action: 'bill.pay',
      entity: 'bill',
      entityId: billId,
      userId: toDbId(actor.userId),
      authorizedBy: actor.authorizedBy ? toDbId(actor.authorizedBy) : null,
      deviceId: toDbId(actor.deviceId),
      branchId,
      ip: actor.ip,
      after: { total: money(fresh.total), tip: money(tip), payments: input.payments.length },
    });
    const closed = await closeIfPaid(tx, occupancy.id, now);
    return {
      receipt: await receiptOf(tx, id, closed),
      created: true,
      occupancyId: toApiId(occupancy.id),
      ...(invoiceId ? { invoiceId } : {}),
    };
  });
}

/** GET /api/bills/:id/receipt (bill.reprint): datos para reimprimir el recibo. */
export async function getReceipt(
  prisma: PrismaClient,
  branchId: string,
  billId: string,
  actor: Actor,
) {
  return prisma.$transaction(async (tx) => {
    const bill = await tx.bill.findUnique({ where: { id: toDbId(billId) } });
    if (!bill) throw new AppError('NOT_FOUND', 'La cuenta no existe');
    const occupancy = await operableOccupancy(tx, branchId, bill.occupancyId, actor);
    if (bill.status !== 'PAGADA')
      throw new AppError('VALIDATION_ERROR', 'La cuenta todavía no está pagada');
    return receiptOf(tx, bill.id, occupancy.status === 'CERRADA');
  });
}
