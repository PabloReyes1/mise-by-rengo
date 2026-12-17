// Cuentas de la mesa (Docs/05 paso 10, RF-102 a RF-104, #17 del plan): ver qué lleva cada cuenta,
// crear cuentas, mover ítems marcados, separar unidades de una línea, renombrar e imprimir la
// pre-cuenta. Reasignado a Deniscito (doc 17 §3.1).
import type { Bill } from '@mise/shared/contracts/billing';
import type { OrderItem } from '@mise/shared/contracts/orders';
import {
  ArrowLeft,
  ArrowRightLeft,
  Pencil,
  Percent,
  Plus,
  Printer,
  Scissors,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  useFelReceiptInfo,
  usePublicConfig,
  useRegional,
  useTicketPrinter,
} from '../../../core/config/index.js';
import { formatDateTime, formatMoney } from '../../../core/format/index.js';
import { QrShowDialog, useConnectivity } from '../../../core/offline/index.js';
import { useDevice } from '../../../core/session/index.js';
import {
  precuentaDocument,
  reciboDocument,
  reciboFelFrom,
  reciboFelOffline,
} from '../../../core/print/index.js';
import {
  Badge,
  Button,
  Card,
  Modal,
  NumberStepper,
  Select,
  TextInput,
  type BadgeTone,
} from '../../../core/ui/index.js';
import { useAuthorizedAction } from '../api/authorized-action.js';
import {
  useCreateBill,
  useMoveItems,
  useApplyDiscount,
  useBillDiscounts,
  usePayBill,
  useRemoveDiscount,
  usePrecheck,
  useRenameBill,
  useSplitItem,
} from '../api/bill-api.js';
import { useFloor, useOccupancy } from '../api/floor-api.js';
import { useOccupancyBills, useOccupancyOrders } from '../api/order-api.js';
import { actionError, QUEUED_MESSAGE } from '../components/errors.js';
import { occupancyTitle } from '../components/occupancy-title.js';
import { DiscountDialog } from '../components/DiscountDialog.js';
import { PaymentDialog, type PaymentResult } from '../components/PaymentDialog.js';
import { localBillTotals, precuentaQrTexts } from '../components/precuenta-qr.js';

const BILL_STATUS: Record<Bill['status'], { label: string; tone: BadgeTone }> = {
  ABIERTA: { label: 'Abierta', tone: 'neutral' },
  PRECUENTA: { label: 'Pre-cuenta impresa', tone: 'warning' },
  PAGADA: { label: 'Pagada', tone: 'success' },
  ELIMINADA: { label: 'Eliminada', tone: 'neutral' },
};

const itemDetail = (i: OrderItem) =>
  [
    ...i.modifiers.map((m) => m.name),
    ...i.components.map(
      (c) =>
        `${c.name}${c.modifiers.length ? ` (${c.modifiers.map((m) => m.name).join(', ')})` : ''}`,
    ),
  ].join(', ');

export function BillsPage() {
  const { id = '' } = useParams();
  // La pantalla Caja manda su caja: el cobro se anota en ella (SC-59); desde el celular, en la principal
  const cashRegisterId = (useLocation().state as { cashRegisterId?: string } | null)
    ?.cashRegisterId;
  const occupancy = useOccupancy(id);
  const floor = useFloor();
  const bills = useOccupancyBills(id);
  const orders = useOccupancyOrders(id);
  const regional = useRegional();
  const printReceipt = useTicketPrinter('RECIBO');
  const printPrecheckDoc = useTicketPrinter('PRECUENTA');
  const config = usePublicConfig();
  const connection = useConnectivity();
  const device = useDevice();
  const authorized = useAuthorizedAction();
  const create = useCreateBill(id);
  const rename = useRenameBill(id);
  const move = useMoveItems(id);
  const split = useSplitItem(id);
  const precheck = usePrecheck(id);
  const pay = usePayBill(id);
  const applyDiscount = useApplyDiscount(id);
  const removeDiscount = useRemoveDiscount(id);
  const [discounting, setDiscounting] = useState<Bill | null>(null);
  const discountsQuery = useBillDiscounts(discounting?.id ?? null);
  const navigate = useNavigate();
  const [paying, setPaying] = useState<Bill | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState<string>('');
  const [splitting, setSplitting] = useState<OrderItem | null>(null);
  const [renaming, setRenaming] = useState<Bill | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Datos del emisor para la factura FEL: hook antes de los return tempranos (reglas de hooks)
  const felInfo = useFelReceiptInfo();
  // Pre-cuenta sin conexión: QR para cobrarla en caja (Docs/09 §6.5)
  const [qr, setQr] = useState<{
    bill: string;
    texts: string[] | null;
    error: string | null;
  } | null>(null);

  // Desde Caja se vuelve a Caja; desde el celular, a la mesa
  const back = (
    <Link
      to={cashRegisterId ? '/caja' : `/mesero/ocupacion/${id}`}
      className="flex min-h-12 items-center gap-2 self-start font-semibold"
    >
      <ArrowLeft aria-hidden className="size-5" />{' '}
      {cashRegisterId ? 'Volver a Caja' : 'Volver a la mesa'}
    </Link>
  );
  if (occupancy.isPending || bills.isPending || orders.isPending)
    return <p className="text-base text-secondary">Cargando cuentas…</p>;
  if (!occupancy.data || !bills.data || !orders.data)
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        {back}
        <p role="alert">No se pudieron cargar las cuentas.</p>
      </div>
    );

  const occ = occupancy.data;
  const title = occupancyTitle(occ, floor.data?.zones.flatMap((z) => z.tables) ?? []);
  const list = bills.data;
  const items = orders.data.flatMap((o) => o.items).filter((i) => i.status !== 'CANCELADO');
  const itemsOf = (b: Bill) => items.filter((i) => i.billId === b.id);
  const open = list.filter((b) => b.status === 'ABIERTA' || b.status === 'PRECUENTA');
  const offline = connection === 'offline';
  // Regla "a cargo" (Docs/09 §6.1): sin conexión, las cuentas de otro dispositivo son de solo lectura
  const locked = offline && occ.ownerDeviceId !== device?.deviceId;
  const error = actionError(
    create.error ?? rename.error ?? move.error ?? split.error ?? precheck.error,
  );
  const after = (outcome: { status: 'applied' | 'queued' }) => {
    setNotice(outcome.status === 'queued' ? QUEUED_MESSAGE : null);
  };
  const payableCount = list.filter(
    (b) => (b.status === 'ABIERTA' || b.status === 'PRECUENTA') && !locked && itemsOf(b).length > 0,
  ).length;
  const toggle = (itemId: string) =>
    setSelected((s) => (s.includes(itemId) ? s.filter((x) => x !== itemId) : [...s, itemId]));

  const doMove = async () => {
    if (!target || selected.length === 0) return;
    const targetBill = list.find((b) => b.id === target);
    if (!targetBill) return;
    // El servidor pide la versión de cada ítem que se mueve (SC-50). Con conexión se vuelven a
    // leer los pedidos para no mandar versiones viejas
    const freshOrders = navigator.onLine ? ((await orders.refetch()).data ?? []) : [];
    const freshItems = freshOrders.length ? freshOrders.flatMap((o) => o.items) : items;
    const versions = Object.fromEntries(
      freshItems.filter((i) => selected.includes(i.id)).map((i) => [i.id, i.version]),
    );
    authorized.run(
      move,
      { itemIds: selected, target: targetBill, versions },
      `Mover a ${targetBill.name}`,
      {
        onDone: (o) => {
          setSelected([]);
          after(o);
        },
      },
    );
  };

  // Cobro (H3 #19): con la versión fresca de la cuenta; al aplicarse se imprime el recibo
  const felFormat = {
    money: (a: string) => formatMoney(a, regional),
    dateTime: (iso: string) => formatDateTime(iso, regional),
  };
  const collect = async (bill: Bill, result: PaymentResult) => {
    const fresh = navigator.onLine ? ((await bills.refetch()).data ?? list) : list;
    const current = fresh.find((b) => b.id === bill.id) ?? bill;
    authorized.run(
      pay,
      { bill: current, body: { ...result, version: current.version, cashRegisterId } },
      `Cobrar ${bill.name}`,
      {
        onDone: (o) => {
          setPaying(null);
          if (o.status === 'applied') {
            const r = o.data;
            const cashPay = r.payments.find((p) => p.tendered);
            void printReceipt(
              reciboDocument({
                restaurant: config.data?.tradeName ?? '',
                folio: r.bill.folio ?? '',
                paidAt: formatDateTime(r.paidAt, regional),
                where: `${title} · ${r.bill.name}`,
                cashier: r.receivedByName,
                waiter: occ.waiterName,
                customer: r.bill.customerTaxName
                  ? `${r.bill.customerNit ?? 'CF'} · ${r.bill.customerTaxName}`
                  : (r.bill.customerNit ?? 'CF'),
                items: r.items.map((i) => ({
                  quantity: i.quantity,
                  name: i.productName,
                  amount: formatMoney(i.lineTotal, regional),
                })),
                subtotal: formatMoney(r.bill.subtotal, regional),
                discount:
                  r.bill.discountTotal !== '0.00'
                    ? formatMoney(r.bill.discountTotal, regional)
                    : null,
                tip: r.bill.tipAmount !== '0.00' ? formatMoney(r.bill.tipAmount, regional) : null,
                total: formatMoney(r.totalPaid, regional),
                payments: r.payments.map((p) => ({
                  label: p.reference ? `${p.methodName} (Ref. ${p.reference})` : p.methodName,
                  amount: formatMoney(p.amount, regional),
                })),
                cash: cashPay?.tendered
                  ? {
                      tendered: formatMoney(cashPay.tendered, regional),
                      change: formatMoney(r.change, regional),
                    }
                  : null,
                reprint: false,
                legend: 'Este documento no es una factura.',
                fel: r.invoice ? reciboFelFrom(r.invoice, felFormat) : null,
              }),
            );
            if (r.occupancyClosed)
              void navigate(cashRegisterId ? '/caja' : '/mesero', { state: { closed: title } });
          } else if (result.invoice?.contingency && felInfo.data) {
            // Sin internet: el cliente se lleva el documento en contingencia (Docs/22 §5.2); el
            // cobro y la factura se certifican al volver la conexión
            const c = result.invoice.contingency;
            const due = (Number(current.total) + Number(result.tipAmount)).toFixed(2);
            void printReceipt(
              reciboDocument({
                restaurant: config.data?.tradeName ?? '',
                folio: 'SIN CONEXIÓN',
                paidAt: formatDateTime(c.issuedAt, regional),
                where: `${title} · ${current.name}`,
                cashier: '',
                waiter: occ.waiterName,
                customer: result.invoice.receiverId,
                items: itemsOf(current).map((i) => ({
                  quantity: i.quantity,
                  name: i.productName,
                  amount: formatMoney(i.lineTotal, regional),
                })),
                subtotal: formatMoney(current.subtotal, regional),
                discount:
                  current.discountTotal !== '0.00'
                    ? formatMoney(current.discountTotal, regional)
                    : null,
                tip: result.tipAmount !== '0.00' ? formatMoney(result.tipAmount, regional) : null,
                total: formatMoney(due, regional),
                payments: result.payments.map((p) => ({
                  label: 'Pago',
                  amount: formatMoney(p.amount, regional),
                })),
                cash: null,
                reprint: false,
                legend: 'Cobrado sin conexión.',
                fel: reciboFelOffline(
                  felInfo.data,
                  {
                    accessNumber: c.accessNumber,
                    issuedAt: c.issuedAt,
                    receiverId: result.invoice.receiverId,
                    receiverName: result.invoice.receiverName ?? '',
                    total: current.total,
                  },
                  felFormat,
                ),
              }),
            );
          }
          after(o);
        },
      },
    );
  };

  const printPrecheck = (bill: Bill) => {
    const position = `${list.indexOf(bill) + 1} de ${list.length}`;
    const print = (data: {
      items: OrderItem[];
      subtotal: string;
      discount: string;
      total: string;
      tip: { pct: string; amount: string; totalWithTip: string } | null;
      reprint: boolean;
      offline?: boolean;
      qrCodes?: string[] | null;
    }) => {
      const doc = precuentaDocument({
        restaurant: config.data?.tradeName ?? '',
        where: title,
        billName: bill.name,
        billPosition: position,
        waiterName: occ.waiterName,
        guests: occ.tableId ? occ.guests : null,
        printedAt: formatDateTime(new Date().toISOString(), regional),
        items: data.items.map((i) => ({
          quantity: i.quantity,
          name: i.productName,
          detail: itemDetail(i),
          amount: formatMoney(i.lineTotal, regional),
        })),
        subtotal: formatMoney(data.subtotal, regional),
        discount: data.discount !== '0.00' ? formatMoney(data.discount, regional) : null,
        total: formatMoney(data.total, regional),
        tip: data.tip,
        reprint: data.reprint,
        offline: data.offline ?? false,
      });
      void printPrecheckDoc(
        data.qrCodes
          ? {
              ...doc,
              lines: [
                ...doc.lines,
                {
                  kind: 'text',
                  text: 'SIN CONEXIÓN: para cobrar, escanea este código en caja',
                  align: 'center',
                  bold: true,
                },
              ],
              qrCodes: data.qrCodes,
            }
          : doc,
      );
    };
    authorized.run(precheck, { bill }, `Pre-cuenta de ${bill.name}`, {
      onDone: (o) => {
        if (o.status === 'applied') {
          const r = o.data;
          print({
            items: r.items,
            subtotal: r.bill.subtotal,
            discount: r.bill.discountTotal,
            total: r.bill.total,
            tip: r.tipPct
              ? {
                  pct: r.tipPct,
                  amount: formatMoney(r.tipAmount, regional),
                  totalWithTip: formatMoney(r.totalWithTip, regional),
                }
              : null,
            reprint: r.reprint,
          });
        } else {
          // Sin conexión: se imprime con lo que hay en el celular (Docs/09 §8), sin propina, y
          // con el QR para cobrarla en caja; el QR también se muestra en pantalla (Docs/09 §6.5)
          const totals = localBillTotals(bill, itemsOf(bill));
          setQr({ bill: bill.name, texts: null, error: null });
          void precuentaQrTexts(bill, itemsOf(bill), {
            where: title,
            waiterName: occ.waiterName,
            detail: itemDetail,
          }).then((qrCodes) => {
            print({
              items: totals.live,
              subtotal: totals.subtotal,
              discount: totals.discount,
              total: totals.total,
              tip: null,
              reprint: bill.status === 'PRECUENTA',
              offline: true,
              qrCodes,
            });
            setQr({
              bill: bill.name,
              texts: qrCodes,
              error: qrCodes
                ? null
                : 'Este celular todavía no tiene la llave de los QR: ábrelo una vez con conexión. En caja, cobra con el folio y el total.',
            });
          });
        }
        after(o);
      },
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-32">
      {back}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <h2 className="text-xl font-bold">Cuentas · {title}</h2>
          <p className="text-sm text-secondary">
            Para dividir, marca ítems y muévelos a otra cuenta.
          </p>
        </div>
        <Button
          variant="outline"
          icon={<Plus />}
          disabled={locked}
          loading={create.isPending}
          onClick={() =>
            authorized.run(create, { name: `Cuenta ${list.length + 1}` }, 'Crear una cuenta', {
              onDone: after,
            })
          }
        >
          Nueva cuenta
        </Button>
      </header>
      {locked && (
        <p role="status" className="rounded-md bg-warning p-3 text-base text-primary">
          Sin conexión: esta mesa está a cargo de otro dispositivo. Se ve como estaba la última vez
          y no se puede cobrar ni cambiar desde aquí.
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md bg-surface p-3 text-base">
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-md border-2 border-error bg-background px-4 py-3 text-base"
        >
          {error}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        {list.map((b) => {
          const st = BILL_STATUS[b.status];
          const mine = itemsOf(b);
          const editable = (b.status === 'ABIERTA' || b.status === 'PRECUENTA') && !locked;
          // Sin conexión, el total sale de los ítems del celular (también los enviados sin conexión)
          const totals = offline
            ? localBillTotals(b, mine)
            : { subtotal: b.subtotal, discount: b.discountTotal, total: b.total };
          const payable = editable && mine.length > 0;
          return (
            <li key={b.id}>
              <Card variant="outlined" className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {editable ? (
                    <button
                      type="button"
                      onClick={() => setRenaming(b)}
                      className="-ml-2 flex min-h-12 items-center gap-2 rounded-md px-2 text-left text-lg font-bold hover:bg-surface"
                      aria-label={`Renombrar ${b.name}`}
                    >
                      {b.name}
                      <Pencil aria-hidden className="size-4 text-secondary" />
                    </button>
                  ) : (
                    <h3 className="text-lg font-bold">{b.name}</h3>
                  )}
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                {mine.length === 0 ? (
                  <p className="text-base text-secondary">
                    Sin ítems.
                    {editable && list.length > 1
                      ? ' Marca ítems de otra cuenta y muévelos aquí.'
                      : ''}
                  </p>
                ) : (
                  <ul className="flex flex-col divide-y divide-surface">
                    {mine.map((i) => {
                      const content = (
                        <>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="text-base">
                              <span className="font-semibold tabular">{i.quantity} ×</span>{' '}
                              {i.productName}
                            </span>
                            {itemDetail(i) && (
                              <span className="text-sm text-secondary">{itemDetail(i)}</span>
                            )}
                          </span>
                          <span className="shrink-0 text-base tabular">
                            {formatMoney(i.lineTotal, regional)}
                          </span>
                        </>
                      );
                      return (
                        <li key={i.id} className="flex items-center gap-1">
                          {editable ? (
                            // Toda la fila marca el ítem: blanco grande para el dedo
                            <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2">
                              <input
                                type="checkbox"
                                className="size-5 shrink-0 accent-primary"
                                checked={selected.includes(i.id)}
                                onChange={() => toggle(i.id)}
                                aria-label={`Marcar ${i.quantity} × ${i.productName}`}
                              />
                              {content}
                            </label>
                          ) : (
                            <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2">
                              {content}
                            </div>
                          )}
                          {editable && i.quantity > 1 && (
                            <button
                              type="button"
                              onClick={() => setSplitting(i)}
                              aria-label={`Separar unidades de ${i.productName}`}
                              className="flex size-12 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-surface"
                            >
                              <Scissors aria-hidden className="size-5" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <dl className="flex flex-col gap-1 border-t border-accent pt-3 text-base">
                  {totals.discount !== '0.00' && (
                    <>
                      <div className="flex justify-between gap-3">
                        <dt>Subtotal</dt>
                        <dd className="tabular">{formatMoney(totals.subtotal, regional)}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>Descuento</dt>
                        <dd className="tabular">−{formatMoney(totals.discount, regional)}</dd>
                      </div>
                    </>
                  )}
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-lg font-bold">Total</dt>
                    <dd className="text-xl font-bold tabular">
                      {formatMoney(totals.total, regional)}
                    </dd>
                  </div>
                </dl>
                {payable && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      icon={<Printer />}
                      loading={precheck.isPending && precheck.variables?.bill.id === b.id}
                      onClick={() => printPrecheck(b)}
                    >
                      {b.status === 'PRECUENTA' ? 'Reimprimir' : 'Pre-cuenta'}
                    </Button>
                    <Button variant="outline" icon={<Percent />} onClick={() => setDiscounting(b)}>
                      Descuento
                    </Button>
                    {/* Una sola acción primary por vista: con varias cuentas, cada Cobrar es secondary */}
                    <Button
                      size="lg"
                      variant={payableCount === 1 ? 'primary' : 'secondary'}
                      icon={<Wallet />}
                      className="col-span-2"
                      onClick={() => setPaying(b)}
                    >
                      Cobrar {b.name}
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>

      {selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-accent bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-5xl flex-wrap items-end gap-3">
            <Select
              label={`Mover ${selected.length} ${selected.length === 1 ? 'ítem' : 'ítems'} a`}
              value={target}
              options={[
                { value: '', label: 'Elige la cuenta' },
                ...open.map((b) => ({ value: b.id, label: b.name })),
              ]}
              onChange={(e) => setTarget(e.target.value)}
              className="min-w-40 flex-1"
            />
            <Button
              icon={<ArrowRightLeft />}
              disabled={!target}
              loading={move.isPending}
              onClick={() => void doMove()}
            >
              Mover
            </Button>
          </div>
        </div>
      )}

      <SplitDialog
        item={splitting}
        bills={open}
        loading={split.isPending}
        onClose={() => setSplitting(null)}
        onConfirm={(quantity, targetBillId) => {
          const item = splitting!;
          authorized.run(
            split,
            {
              itemId: item.id,
              name: item.productName,
              quantity,
              version: item.version,
              targetBillId,
            },
            `Separar ${quantity} de ${item.productName}`,
            {
              onDone: (o) => {
                setSplitting(null);
                after(o);
              },
            },
          );
        }}
      />
      <DiscountDialog
        bill={discounting}
        items={discounting ? itemsOf(discounting) : []}
        discounts={discountsQuery.data?.discounts ?? []}
        loading={applyDiscount.isPending || removeDiscount.isPending}
        error={actionError(applyDiscount.error ?? removeDiscount.error)}
        onClose={() => setDiscounting(null)}
        onApply={(input) => {
          const bill = discounting!;
          authorized.run(applyDiscount, { bill, body: input }, `Descuento en ${bill.name}`, {
            onDone: (o) => {
              applyDiscount.refresh(bill.id);
              after(o);
            },
          });
        }}
        onRemove={(d) => removeDiscount.mutate({ discountId: d.id, billId: discounting!.id })}
      />
      <QrShowDialog
        open={qr !== null}
        onClose={() => setQr(null)}
        title={qr ? `Pre-cuenta de ${qr.bill} para caja` : 'Pre-cuenta para caja'}
        description="Sin conexión, la caja no ve esta cuenta: en caja, toca Cobrar pre-cuenta y escanea este código (o el del papel)."
        texts={qr?.texts ?? null}
        error={qr?.error ?? null}
      />
      <PaymentDialog
        bill={paying}
        isTakeaway={!occ.tableId}
        loading={pay.isPending}
        error={actionError(pay.error)}
        onClose={() => setPaying(null)}
        onPay={(result) => void collect(paying!, result)}
      />
      <RenameDialog
        bill={renaming}
        loading={rename.isPending}
        onClose={() => setRenaming(null)}
        onSave={(name) => {
          const bill = renaming!;
          authorized.run(rename, { bill, name }, `Renombrar ${bill.name}`, {
            onDone: (o) => {
              setRenaming(null);
              after(o);
            },
          });
        }}
      />
      {authorized.dialog}
    </div>
  );
}

function SplitDialog({
  item,
  bills,
  loading,
  onClose,
  onConfirm,
}: {
  item: OrderItem | null;
  bills: Bill[];
  loading: boolean;
  onClose: () => void;
  onConfirm: (quantity: number, targetBillId: string | undefined) => void;
}) {
  return (
    <Modal
      open={item !== null}
      onClose={onClose}
      title={item ? `Separar ${item.productName}` : 'Separar'}
      description="Pasa algunas unidades a otra línea, por ejemplo para cobrarlas en otra cuenta."
    >
      {item && (
        <SplitForm
          key={item.id}
          item={item}
          bills={bills}
          loading={loading}
          onConfirm={onConfirm}
        />
      )}
    </Modal>
  );
}

function SplitForm({
  item,
  bills,
  loading,
  onConfirm,
}: {
  item: OrderItem;
  bills: Bill[];
  loading: boolean;
  onConfirm: (quantity: number, targetBillId: string | undefined) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [target, setTarget] = useState('');
  return (
    <div className="flex flex-col gap-4">
      <NumberStepper
        label="Unidades a separar"
        value={quantity}
        onChange={setQuantity}
        min={1}
        max={item.quantity - 1}
      />
      <Select
        label="Llevarlas a"
        value={target}
        options={[
          { value: '', label: 'La misma cuenta' },
          ...bills.filter((b) => b.id !== item.billId).map((b) => ({ value: b.id, label: b.name })),
        ]}
        onChange={(e) => setTarget(e.target.value)}
      />
      <Button
        icon={<Scissors />}
        loading={loading}
        onClick={() => onConfirm(quantity, target || undefined)}
      >
        Separar {quantity} de {item.quantity}
      </Button>
    </div>
  );
}

function RenameDialog({
  bill,
  loading,
  onClose,
  onSave,
}: {
  bill: Bill | null;
  loading: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  return (
    <Modal open={bill !== null} onClose={onClose} title="Renombrar cuenta">
      {bill && <RenameForm key={bill.id} bill={bill} loading={loading} onSave={onSave} />}
    </Modal>
  );
}

function RenameForm({
  bill,
  loading,
  onSave,
}: {
  bill: Bill;
  loading: boolean;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(bill.name);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <TextInput
        label="Nombre"
        hint='Ej. "Ana" o "Cuenta 2"'
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
      />
      <Button type="submit" disabled={!name.trim()} loading={loading}>
        Guardar
      </Button>
    </form>
  );
}
