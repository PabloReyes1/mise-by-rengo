// GET /api/dashboard/today (Docs/12 §2, RF-150 a RF-153). Cada indicador del día de negocio actual
// contra el mismo día de la semana anterior hasta la misma hora. Con dashboard.view_own (mesero)
// solo cuenta sus mesas.
import type { Compared, Dashboard } from '@mise/shared/contracts/reports';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { change, empty, sql, type DecimalInput, type Filters } from './query.js';

type Row = Record<string, unknown>;
const D = (v: unknown) => new Prisma.Decimal((v ?? 0) as DecimalInput);

function compared(value: unknown, previous: unknown, decimals = 2): Compared {
  return {
    value: D(value).toFixed(decimals),
    previous: D(previous).toFixed(decimals),
    changePct: change(value, previous),
  };
}

export async function dashboardToday(
  db: PrismaClient,
  f: Pick<Filters, 'branches' | 'viewerId'>,
  scope: 'ALL' | 'OWN',
): Promise<Dashboard> {
  const branches = f.branches;
  const [{ today }] = (await db.$queryRaw<{ today: Date }[]>(
    sql`SELECT semantic.business_date(now(), ${branches[0] ?? null}::uuid) AS today`,
  )) as [{ today: Date }];
  const day = today.toISOString().slice(0, 10);
  const own = scope === 'OWN';
  const waiter = own ? sql`AND waiter_id = ${f.viewerId}::uuid` : empty;
  const inBranches = sql`branch_id = ANY(${branches}::uuid[])`;

  // "Hoy" y "hace 7 días hasta esta hora"
  const periods = sql`(VALUES (0, ${day}::date, 'infinity'::timestamptz), (1, ${day}::date - 7, now() - interval '7 days')) AS p(k, d, until)`;

  const sales = await db.$queryRaw<Row[]>(sql`
    WITH b AS (
      SELECT p.k, bp.* FROM ${periods}
      JOIN semantic.bills_paid bp ON bp.business_date = p.d AND bp.paid_at <= p.until
      WHERE bp.branch_id = ANY(${branches}::uuid[]) ${waiter}
    ), o AS (
      SELECT DISTINCT ON (k, occupancy_id) k, occupancy_id, guests FROM b ORDER BY k, occupancy_id, paid_at DESC
    )
    SELECT p.k,
      (SELECT COALESCE(SUM(net_sales), 0) FROM b WHERE b.k = p.k) AS net,
      (SELECT COALESCE(SUM(tip), 0) FROM b WHERE b.k = p.k)       AS tips,
      (SELECT COUNT(*) FROM o WHERE o.k = p.k)                     AS orders,
      (SELECT COALESCE(SUM(guests), 0) FROM o WHERE o.k = p.k)     AS guests
    FROM ${periods} ORDER BY p.k`);
  const [cur, prev] = sales as [Row, Row];
  const ticket = (r: Row) =>
    Number(r['orders']) > 0 ? D(r['net']).div(Number(r['orders'])) : D(0);

  const kitchen = await db.$queryRaw<Row[]>(sql`
    SELECT p.k, AVG(kt.prep_s) AS prep, AVG(kt.delivery_s) AS delivery
    FROM ${periods}
    LEFT JOIN semantic.kitchen_times kt ON kt.business_date = p.d AND kt.sent_at <= p.until
      AND kt.branch_id = ANY(${branches}::uuid[]) ${own ? sql`AND kt.waiter_id = ${f.viewerId}::uuid` : empty}
    GROUP BY p.k ORDER BY p.k`);

  const cancels = await db.$queryRaw<Row[]>(sql`
    SELECT p.k, COUNT(c.item_id) AS n, COALESCE(SUM(c.amount), 0) AS amount
    FROM ${periods}
    LEFT JOIN semantic.cancellations c ON c.business_date = p.d AND c.cancelled_at <= p.until
      AND c.branch_id = ANY(${branches}::uuid[]) ${own ? sql`AND c.waiter_id = ${f.viewerId}::uuid` : empty}
    GROUP BY p.k ORDER BY p.k`);

  const discounts = await db.$queryRaw<Row[]>(sql`
    SELECT p.k, COUNT(d.discount_id) AS n, COALESCE(SUM(d.amount), 0) AS amount
    FROM ${periods}
    LEFT JOIN semantic.discounts d ON d.business_date = p.d AND d.created_at <= p.until
      AND d.branch_id = ANY(${branches}::uuid[]) ${own ? sql`AND d.user_id = ${f.viewerId}::uuid` : empty}
    GROUP BY p.k ORDER BY p.k`);

  const [methods, top, live, reopens, settings] = await Promise.all([
    db.$queryRaw<Row[]>(sql`
      SELECT pay.method, COUNT(*) AS n, SUM(pay.amount) AS amount
      FROM semantic.payments pay JOIN semantic.bills_paid bp ON bp.bill_id = pay.bill_id
      WHERE pay.business_date = ${day}::date AND pay.branch_id = ANY(${branches}::uuid[])
        ${own ? sql`AND bp.waiter_id = ${f.viewerId}::uuid` : empty}
      GROUP BY pay.method_id, pay.method ORDER BY amount DESC`),
    db.$queryRaw<Row[]>(sql`
      SELECT MAX(product) AS product, SUM(quantity) AS quantity, SUM(net_amount) AS amount
      FROM semantic.sales_items WHERE business_date = ${day}::date AND ${inBranches} ${waiter}
      GROUP BY product_id ORDER BY quantity DESC, amount DESC LIMIT 5`),
    db.$queryRaw<Row[]>(sql`
      SELECT
        (SELECT COUNT(*) FROM occupancies WHERE status = 'ABIERTA' AND table_id IS NOT NULL AND ${inBranches} ${waiter}) AS tables,
        (SELECT COUNT(*) FROM occupancies WHERE status = 'ABIERTA' AND table_id IS NULL AND ${inBranches} ${waiter}) AS takeaway,
        (SELECT COUNT(*) FROM orders o JOIN occupancies oc ON oc.id = o.occupancy_id
          WHERE o.status IN ('ENVIADO', 'EN_PREPARACION') AND o.branch_id = ANY(${branches}::uuid[])
          ${own ? sql`AND oc.waiter_id = ${f.viewerId}::uuid` : empty}) AS kitchen`),
    db.$queryRaw<Row[]>(sql`
      SELECT COUNT(*) AS n FROM audit_log
      WHERE action = 'bill.reopen' AND ${inBranches}
        AND semantic.business_date(at, branch_id) = ${day}::date
        ${own ? sql`AND user_id = ${f.viewerId}::uuid` : empty}`),
    db.clientSettings.findFirst({ select: { tipsEnabled: true } }),
  ]);

  const [kc, kp] = kitchen as [Row, Row];
  const [cc, cp] = cancels as [Row, Row];
  const [dc, dp] = discounts as [Row, Row];
  const l = live[0]!;
  return {
    businessDate: day,
    generatedAt: new Date().toISOString(),
    scope,
    sales: compared(cur['net'], prev['net']),
    orders: compared(cur['orders'], prev['orders'], 0),
    avgTicket: compared(ticket(cur), ticket(prev)),
    guests: compared(cur['guests'], prev['guests'], 0),
    paymentsByMethod: methods.map((m) => ({
      method: String(m['method']),
      count: Number(m['n']),
      amount: D(m['amount']).toFixed(2),
    })),
    openTables: Number(l['tables']),
    openTakeaway: Number(l['takeaway']),
    ordersInKitchen: Number(l['kitchen']),
    prepAvg: compared(kc['prep'], kp['prep'], 0),
    deliveryAvg: compared(kc['delivery'], kp['delivery'], 0),
    topProducts: top.map((t) => ({
      product: String(t['product']),
      quantity: D(t['quantity']).toDecimalPlaces(3).toString(),
      amount: D(t['amount']).toFixed(2),
    })),
    cancellations: {
      count: compared(cc['n'], cp['n'], 0),
      amount: compared(cc['amount'], cp['amount']),
    },
    reopens: Number(reopens[0]!['n']),
    discounts: {
      count: compared(dc['n'], dp['n'], 0),
      amount: compared(dc['amount'], dp['amount']),
    },
    tips: settings?.tipsEnabled ? compared(cur['tips'], prev['tips']).value : null,
  };
}
