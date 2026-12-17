// Seed de pruebas, QA y demo (Docs/14 §0). BORRA la base y la deja con:
//   - la plantilla restaurante-basico con menú, mesas, el usuario dev y los usuarios de demo;
//   - N días de operación simulada (por defecto 30): turnos de caja, mesas, para llevar, cuentas
//     divididas, descuentos, cancelaciones, propinas, cobros en efectivo y tarjeta, retiros y cortes;
//   - "hoy" en vivo: un turno abierto y mesas en cada estado (libre, en cola, en preparación, lista,
//     entregada, pidió cuenta, cuenta dividida a medio cobrar) y un para llevar.
// Todo entra por la API real (mismas reglas, permisos, folios, auditoría y vistas de reportes);
// para los días anteriores se adelanta el reloj de Node con la hora de ese día.
//
// Uso (desde backend/, con DATABASE_URL en .env):
//   pnpm --filter @mise/backend seed:demo                 30 días, semilla 42
//   pnpm --filter @mise/backend seed:demo --dias 7 --semilla 7
//   pnpm --filter @mise/backend seed:demo --libres 5,6,10   esas mesas quedan libres hoy (E2E)
//   pnpm --filter @mise/backend seed:demo --si            obligatorio si la base no se llama
//                                                          *dev*, *test*, *qa*, *demo* o *staging*
// NUNCA en la base de un cliente real.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { MenuResponse } from '@mise/shared/contracts/catalog';
import { newId } from '@mise/shared/domain/ids';
import { buildApp, type App } from './core/app.js';
import { createPrisma } from './core/db.js';
import { toApiId } from './core/ids.js';
import { parseEnv } from './core/env.js';
import { tagged } from './core/logger.js';
import { seedClient } from './core/seed.js';
import { applySemanticViews } from './semantic-cli.js';

// ── Reloj desplazable ───────────────────────────────────────────────────────
const RealDate = Date;
let offsetMs = 0;
class ShiftedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(RealDate.now() + offsetMs);
    else super(...(args as [string]));
  }
  static override now(): number {
    return RealDate.now() + offsetMs;
  }
}
globalThis.Date = ShiftedDate as DateConstructor;

/** Guatemala no tiene horario de verano: UTC−6 todo el año (la zona de la plantilla). */
const TZ_OFFSET_H = -6;
function localDay(daysAgo: number): { y: number; m: number; d: number } {
  const local = new RealDate(RealDate.now() + TZ_OFFSET_H * 3_600_000 - daysAgo * 86_400_000);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate() };
}
/** Pone el reloj en `hh:mm` hora del restaurante, `daysAgo` días antes de hoy. */
function setClock(daysAgo: number, minutesOfDay: number): void {
  const { y, m, d } = localDay(daysAgo);
  const target = RealDate.UTC(y, m, d, 0, minutesOfDay) - TZ_OFFSET_H * 3_600_000;
  offsetMs = target - RealDate.now();
}
function realClock(): void {
  offsetMs = 0;
}

// ── Azar reproducible ───────────────────────────────────────────────────────
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Argumentos y base ───────────────────────────────────────────────────────
const { values } = parseArgs({
  options: {
    dias: { type: 'string', default: '30' },
    semilla: { type: 'string', default: '42' },
    si: { type: 'boolean', default: false },
    // Mesas que el estado "en vivo" de hoy no ocupa (las pruebas E2E las abren, Docs/14 §11.1)
    libres: { type: 'string', default: '' },
  },
});
const KEEP_FREE = new Set(
  values.libres
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const DAYS = Math.max(0, Math.min(120, Number(values.dias) || 0));
const rand = prng(Number(values.semilla) || 42);
const chance = (p: number) => rand() < p;
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

if (existsSync('.env')) process.loadEnvFile('.env');
const env = parseEnv({ ...process.env, LOG_LEVEL: 'warn' });
const dbName = new URL(env.DATABASE_URL).pathname.slice(1);
if (!values.si && !/(dev|test|qa|demo|staging)/i.test(dbName)) {
  console.error(
    tagged('BOOT', `La base "${dbName}" no parece de pruebas. Si estás seguro, agrega --si.`),
  );
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);
const log = (msg: string) => console.log(tagged('BOOT', msg));

type Headers = Record<string, string>;
let app: App;

async function call<T = { id: string }>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  headers: Headers,
  payload?: object,
): Promise<T> {
  const res = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  if (res.statusCode >= 300) {
    throw new Error(`${method} ${url} → ${res.statusCode} ${res.payload.slice(0, 300)}`);
  }
  return (res.payload ? res.json() : null) as T;
}

/** Equipos de cada persona: se registran al entrar la primera vez y se reusan (SC-74). */
const devices = new Map<string, { deviceId: string; deviceToken: string }>();
const tokens = new Map<string, { headers: Headers; at: number }>();
/** Sesión de la persona; vuelve a entrar si su token tiene más de 10 min (del reloj simulado). */
async function login(username: string, password = 'demo-1234'): Promise<Headers> {
  const cached = tokens.get(username);
  if (cached && Math.abs(Date.now() - cached.at) < 600_000) return cached.headers;
  const headers = await freshLogin(username, password);
  tokens.set(username, { headers, at: Date.now() });
  return headers;
}

async function freshLogin(username: string, password: string): Promise<Headers> {
  const saved = devices.get(username);
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: saved ? { 'x-device-id': saved.deviceId, 'x-device-token': saved.deviceToken } : {},
    payload: { username, password },
  });
  if (res.statusCode !== 200) throw new Error(`login ${username} → ${res.payload}`);
  const body = res.json<{
    accessToken: string;
    device: { deviceId: string; deviceToken: string };
  }>();
  if (!saved) {
    devices.set(username, {
      deviceId: body.device.deviceId,
      deviceToken: body.device.deviceToken,
    });
  }
  return {
    authorization: `Bearer ${body.accessToken}`,
    'x-device-id': body.device.deviceId,
  };
}

async function resetDatabase(): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`),
    prisma.$executeRawUnsafe(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`),
  ]);
}

// ── Escenario ───────────────────────────────────────────────────────────────
interface Ctx {
  menu: MenuResponse;
  tables: { id: string; name: string; capacity: number }[];
  registerId: string;
  cash: string;
  card: string;
  reasons: Record<string, string>;
  managerId: string;
}

function lineFor(ctx: Ctx, billId: string) {
  const products = ctx.menu.products.filter((p) => p.status === 'ACTIVE' && !p.isCombo);
  const product = pick(products);
  const modifiers: { modifierId: string; priceDelta: string }[] = [];
  for (const groupId of product.modifierGroupIds) {
    const group = ctx.menu.modifierGroups.find((g) => g.id === groupId);
    if (!group || group.modifiers.length === 0) continue;
    const count = group.minSelect > 0 ? group.minSelect : chance(0.3) ? 1 : 0;
    const shuffled = [...group.modifiers].sort(() => rand() - 0.5).slice(0, count);
    for (const m of shuffled) modifiers.push({ modifierId: m.id, priceDelta: m.priceDelta });
  }
  return {
    id: newId(),
    billId,
    productId: product.id,
    quantity: chance(0.25) ? 2 : 1,
    unitPrice: product.price,
    modifiers,
    ...(chance(0.12) ? { note: pick(['Sin cebolla', 'Poco picante', 'Para compartir']) } : {}),
  };
}

const money = (n: number) => n.toFixed(2);
const NEXT_BILLS = [50, 100, 200];

/** Quién hace cada cosa; la sesión se pide al momento (el reloj avanza). */
const who = (name: string) => () => login(name, name === 'dev' ? 'desarrollo-local' : 'demo-1234');
interface Staff {
  waiters: (() => Promise<Headers>)[];
  cashier: () => Promise<Headers>;
  manager: () => Promise<Headers>;
  kitchen: () => Promise<Headers>;
}

/** Una mesa o para llevar completa, de abrir a cobrar. Devuelve el efectivo que entró. */
async function service(
  ctx: Ctx,
  staff: Staff,
  shiftId: string,
  daysAgo: number,
  start: number,
  opts: {
    table?: { id: string; capacity: number };
    stopAt?: 'ENVIADO' | 'EN_PREPARACION' | 'LISTO' | 'ENTREGADO' | 'PRECUENTA' | 'MEDIA';
  } = {},
): Promise<number> {
  const waiter = pick(staff.waiters);
  let t = start;
  const at = (plus: number) => {
    t += plus;
    setClock(daysAgo, t);
  };
  at(0);
  const guests = opts.table ? between(1, opts.table.capacity) : 1;
  const occ = await call<{ id: string; bills: { id: string }[] }>(
    'POST',
    '/api/occupancies',
    await waiter(),
    {
      id: newId(),
      ...(opts.table
        ? { tableId: opts.table.id, orderTypeCode: 'MESA' }
        : { orderTypeCode: 'PARA_LLEVAR' }),
      guests,
    },
  );
  const billIds: string[] = [occ.bills[0]!.id];
  if ((opts.table && (guests >= 3 ? chance(0.35) : chance(0.05))) || opts.stopAt === 'MEDIA') {
    const second = await call('POST', `/api/occupancies/${occ.id}/bills`, await waiter(), {
      id: newId(),
      name: pick(['Ana', 'Jorge', 'Familia', 'Cuenta 2']),
    });
    billIds.push(second.id);
  }

  const rounds = opts.table ? (chance(0.35) ? 2 : 1) : 1;
  const orders: { id: string; items: { id: string }[] }[] = [];
  for (let r = 0; r < rounds; r++) {
    at(r === 0 ? 3 : between(20, 35));
    const items = Array.from({ length: between(1, Math.max(2, guests + 1)) }, (_, k) =>
      lineFor(ctx, billIds[k % billIds.length]!),
    );
    const order = await call<{ id: string; items: { id: string }[] }>(
      'POST',
      '/api/orders',
      await waiter(),
      {
        id: newId(),
        occupancyId: occ.id,
        clientSentAt: new Date().toISOString(),
        items,
      },
    );
    orders.push(order);
    if (opts.stopAt === 'ENVIADO') return 0;
    at(between(1, 4));
    await call('POST', `/api/orders/${order.id}/accept`, await staff.kitchen(), {});
    if (opts.stopAt === 'EN_PREPARACION') return 0;
    at(between(8, 18));
    await call('POST', `/api/orders/${order.id}/ready`, await staff.kitchen(), {});
    if (opts.stopAt === 'LISTO') return 0;
    at(between(1, 4));
    await call('POST', `/api/orders/${order.id}/deliver`, await waiter(), {});
  }
  if (opts.stopAt === 'ENTREGADO') return 0;

  // Una cancelación de vez en cuando (con el gerente, que tiene el permiso)
  if (chance(0.06)) {
    const order = orders[0]!;
    if (order.items.length > 1) {
      await call('POST', `/api/order-items/${order.items[0]!.id}/cancel`, await staff.manager(), {
        reasonId: ctx.reasons['CANCEL_ITEM'],
      });
    }
  }
  // Descuento de cortesía
  if (chance(0.08)) {
    await call('POST', `/api/bills/${billIds[0]}/discounts`, await staff.manager(), {
      id: newId(),
      reasonId: ctx.reasons['DISCOUNT'],
      target: 'BILL',
      kind: 'PCT',
      value: pick(['10.00', '15.00']),
    });
  }

  at(between(20, 45));
  let cashIn = 0;
  const bills = await call<{ id: string; total: string; version: number; status: string }[]>(
    'GET',
    `/api/occupancies/${occ.id}/bills`,
    await waiter(),
  );
  for (const [index, bill] of bills.entries()) {
    const total = Number(bill.total);
    if (total <= 0) continue;
    if (opts.table) await call('POST', `/api/bills/${bill.id}/precheck`, await waiter(), {});
    if (opts.stopAt === 'PRECUENTA') return 0;
    if (opts.stopAt === 'MEDIA' && index > 0) return 0;
    at(between(3, 10));
    const fresh = (
      await call<{ id: string; version: number }[]>(
        'GET',
        `/api/occupancies/${occ.id}/bills`,
        await waiter(),
      )
    ).find((b) => b.id === bill.id)!;
    const tip = opts.table && chance(0.7) ? Math.round(total * 10) / 100 : 0;
    const amount = total + tip;
    const byCard = chance(0.38);
    const payments = byCard
      ? [
          {
            id: newId(),
            methodId: ctx.card,
            amount: money(amount),
            reference: String(between(1000, 9999)),
          },
        ]
      : [
          {
            id: newId(),
            methodId: ctx.cash,
            amount: money(amount),
            tendered: money(
              chance(0.4)
                ? amount
                : (NEXT_BILLS.find((b) => b >= amount) ?? Math.ceil(amount / 100) * 100),
            ),
          },
        ];
    if (!byCard) cashIn += amount;
    await call('POST', `/api/bills/${bill.id}/pay`, await staff.cashier(), {
      tipAmount: money(tip),
      version: fresh.version,
      cashRegisterId: ctx.registerId,
      payments,
    });
  }
  void shiftId;
  return cashIn;
}

async function day(ctx: Ctx, daysAgo: number): Promise<void> {
  const live = daysAgo === 0;
  setClock(daysAgo, 10 * 60 + 45);
  const staff: Staff = {
    waiters: [who('ana'), who('luis')],
    cashier: who('carlos'),
    manager: who('maria'),
    kitchen: who('cocina'),
  };
  const opening = 500;
  const shift = await call('POST', '/api/shifts', await staff.cashier(), {
    id: newId(),
    cashRegisterId: ctx.registerId,
    openingFloat: money(opening),
  });
  let cash = opening;

  const weekday = new RealDate(
    RealDate.UTC(localDay(daysAgo).y, localDay(daysAgo).m, localDay(daysAgo).d),
  ).getUTCDay();
  const busy = weekday === 5 || weekday === 6 ? 1.6 : weekday === 0 ? 1.3 : 1;
  const count = live ? 6 : Math.round(between(9, 16) * busy);
  // Servicios de mediodía y noche, en orden de hora
  const starts = Array.from({ length: count }, () =>
    chance(0.55) ? between(12 * 60, 14 * 60 + 30) : between(18 * 60, 21 * 60),
  ).sort((a, b) => a - b);
  // Hoy solo lo que ya pasó
  const nowMin = (() => {
    const n = new RealDate(RealDate.now() + TZ_OFFSET_H * 3_600_000);
    return n.getUTCHours() * 60 + n.getUTCMinutes();
  })();
  for (const start of starts) {
    if (live && start > nowMin - 90) continue;
    const table = chance(0.8) ? pick(ctx.tables) : undefined;
    cash += await service(ctx, staff, shift.id, daysAgo, start, table ? { table } : {});
  }

  // Retiro para un proveedor a media tarde
  if (!live || nowMin > 16 * 60) {
    setClock(daysAgo, 16 * 60 + between(0, 50));
    const out = between(5, 15) * 10;
    await call('POST', `/api/shifts/${shift.id}/movements`, await staff.cashier(), {
      id: newId(),
      type: 'RETIRO',
      amount: money(out),
      reasonId: ctx.reasons['CASH_WITHDRAWAL'],
      note: pick(['Pago a proveedor de verduras', 'Compra de hielo', 'Gas']),
      // El cajero no tiene cash.movement: lo autoriza la gerente con su PIN (🔑)
      authorization: { userId: ctx.managerId, pin: '2222' },
    });
    cash -= out;
  }

  if (live) {
    // Mesas en cada estado, a la hora real
    realClock();
    const free = ctx.tables.filter((t) => !KEEP_FREE.has(t.name));
    const take = () => free.splice(Math.floor(rand() * free.length), 1)[0]!;
    const minutes = nowMin;
    const states = [
      'ENVIADO',
      'EN_PREPARACION',
      'LISTO',
      'ENTREGADO',
      'PRECUENTA',
      'MEDIA',
    ] as const;
    for (const stopAt of states) {
      await service(ctx, staff, shift.id, 0, minutes, { table: take(), stopAt });
    }
    await service(ctx, staff, shift.id, 0, minutes, { stopAt: 'ENVIADO' });
    log(`Hoy: turno abierto (fondo Q${money(opening)}) y mesas en cada estado.`);
    return;
  }

  // Corte: casi siempre cuadra; a veces falta o sobra un poco
  setClock(daysAgo, 22 * 60 + 30);
  await call('POST', `/api/shifts/${shift.id}/start-close`, await staff.cashier(), {});
  const diff = chance(0.15) ? pick([-20, -5, 10]) : 0;
  await call('POST', `/api/shifts/${shift.id}/close`, await staff.cashier(), {
    countedCash: money(cash + diff),
    ...(diff !== 0
      ? { comment: diff < 0 ? 'Faltante en el conteo' : 'Sobrante en el conteo' }
      : {}),
  });
}

try {
  realClock();
  log(`Base: ${dbName}. Borrando datos…`);
  await resetDatabase();
  applySemanticViews(env.DATABASE_URL);
  const seeded = await seedClient(prisma, {
    templatesDir: join(import.meta.dirname, '..', '..', 'templates'),
    template: 'restaurante-basico',
    tradeName: 'Restaurante de Prueba',
    plan: 'MVP',
    adminUsername: 'admin',
    withMenu: true,
    withTables: true,
    devUser: true,
    demoUsers: true,
  });
  await prisma.clientSettings.updateMany({ data: { discountsEnabled: true, tipsEnabled: true } });
  app = await buildApp({
    env,
    prisma,
    checkDb: () => Promise.resolve(),
    licenseCacheMs: 0,
    rateLimits: { loginPerMinute: 100_000 },
  });
  await app.ready();

  const admin = await login('dev', 'desarrollo-local');
  const menu = await call<MenuResponse>('GET', '/api/menu', admin);
  const floor = await call<{
    zones: { tables: { id: string; name: string; capacity: number }[] }[];
  }>('GET', '/api/floor', admin);
  const methods = await call<{ id: string; kind: string }[]>('GET', '/api/payment-methods', admin);
  const registers = await call<{ id: string }[]>('GET', '/api/cash-registers', admin);
  const reasonRows = await prisma.reason.findMany({ where: { active: true } });
  const reasons: Record<string, string> = {};
  for (const r of reasonRows) reasons[r.type] ??= toApiId(r.id);

  const ctx: Ctx = {
    menu,
    tables: floor.zones.flatMap((z) => z.tables),
    registerId: registers[0]!.id,
    cash: methods.find((m) => m.kind === 'CASH')!.id,
    card: methods.find((m) => m.kind === 'CARD')!.id,
    reasons,
    managerId: toApiId((await prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id),
  };

  for (let d = DAYS; d >= 1; d--) {
    await day(ctx, d);
    if (d % 5 === 0) log(`Simulado hasta hace ${d} días…`);
  }
  await day(ctx, 0);
  realClock();

  const counts = {
    cuentas: await prisma.bill.count({ where: { status: 'PAGADA' } }),
    pedidos: await prisma.order.count(),
    turnos: await prisma.shift.count(),
  };
  log(
    `Listo: ${DAYS} días simulados, ${counts.cuentas} cuentas pagadas, ${counts.pedidos} pedidos, ${counts.turnos} turnos.`,
  );
  log('Usuarios (contraseña demo-1234): maria 2222 (Gerente), carlos 3333 (Cajero),');
  log(
    '  ana 1111 y luis 4444 (Mesero), cocina 5555 (Cocina). Desarrollo: dev / desarrollo-local / 0000.',
  );
  log(`Administrador: admin / ${seeded.adminPassword}`);
  await app.close();
} catch (error) {
  console.error(tagged('BOOT', error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
