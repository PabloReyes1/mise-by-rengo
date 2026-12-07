// Detalle de una mesa abierta (o para llevar): comensales, pedidos, cuentas con su total y
// acciones de sala (tomar pedido, entregar, trasladar, unir, transferir).
import type { FloorTable } from '@mise/shared/contracts/floor';
import type { Order, OrderItem } from '@mise/shared/contracts/orders';
import {
  ArrowLeft,
  ArrowRightLeft,
  CircleAlert,
  Clock,
  Info,
  Link2,
  NotebookPen,
  Receipt,
  UserRound,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../../core/api/index.js';
import { useRegional, useTicketPrinter } from '../../../core/config/index.js';
import { formatMoney, formatTime } from '../../../core/format/index.js';
import { QrShowDialog, useConnectivity, useOutbox } from '../../../core/offline/index.js';
import { useDevice, useSession } from '../../../core/session/index.js';
import { sumMoney } from '@mise/shared/domain/billing';
import {
  Badge,
  Button,
  Card,
  cx,
  elapsedLabel,
  elapsedMinutes,
  Modal,
  Select,
  useNow,
} from '../../../core/ui/index.js';
import {
  useBranchUsers,
  useFloor,
  useMergeOccupancy,
  useMoveOccupancy,
  useOccupancy,
  useTransferOccupancy,
  useUpdateGuests,
} from '../api/floor-api.js';
import { useAuthorizedAction } from '../api/authorized-action.js';
import {
  useCancelItem,
  useCancelReasons,
  useDeliverOrder,
  useOccupancyBills,
  useOccupancyOrders,
} from '../api/order-api.js';
import { CancelItemDialog } from '../components/CancelItemDialog.js';
import {
  comandaQrTexts,
  comandaTable,
  printCancellation,
  printOrderComanda,
} from '../components/comanda.js';
import { readyAlerts } from '../hooks/ready-alerts.js';
import { occupancyTitle } from '../components/occupancy-title.js';
import { OrderList } from '../components/OrderList.js';
import { actionError, QUEUED_MESSAGE } from '../components/errors.js';
import { GuestsStepper } from '../components/GuestsStepper.js';
import { TablePickerDialog } from '../components/TablePickerDialog.js';

type Dialog = 'move' | 'merge' | 'transfer' | null;

export function OccupancyPage() {
  const { id = '' } = useParams();
  const occupancy = useOccupancy(id);
  const floor = useFloor();
  const regional = useRegional();
  const printComanda = useTicketPrinter('COMANDA');
  const [dialog, setDialog] = useState<Dialog>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Al volver de tomar el pedido: enviado o guardado sin conexión
  const navState = location.state as { sent?: 'applied' | 'queued'; qrOrderId?: string } | null;
  const sent = navState?.sent;
  const [notice, setNotice] = useState<string | null>(
    sent === 'queued' ? QUEUED_MESSAGE : sent === 'applied' ? 'Pedido enviado a cocina.' : null,
  );
  const queue = useOutbox();
  const connection = useConnectivity();
  const device = useDevice();
  const orders = useOccupancyOrders(id);
  const bills = useOccupancyBills(id);
  const deliver = useDeliverOrder(id);
  const cancelItem = useCancelItem(id);
  const reasons = useCancelReasons();
  const session = useSession();
  const [cancelling, setCancelling] = useState<OrderItem | null>(null);
  const authorized = useAuthorizedAction();
  const now = useNow();

  const move = useMoveOccupancy();
  const merge = useMergeOccupancy();
  const transfer = useTransferOccupancy();
  const guests = useUpdateGuests();
  // QR de la ronda para la pantalla de cocina, sin conexión (Docs/09 §6.5)
  const [qrOrder, setQrOrder] = useState<Order | null>(null);
  const [qrTexts, setQrTexts] = useState<string[] | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const autoQr = useRef(navState?.qrOrderId ?? null);
  useEffect(() => {
    // Recién enviada sin conexión: se abre sola una vez
    const wanted = autoQr.current;
    const order = wanted ? orders.data?.find((o) => o.id === wanted) : undefined;
    if (order && !order.folio) {
      autoQr.current = null;
      setQrOrder(order);
    }
  }, [orders.data]);
  useEffect(() => {
    setQrTexts(null);
    setQrError(null);
    const occ = occupancy.data;
    if (!qrOrder || !occ) return;
    let live = true;
    void comandaQrTexts(qrOrder, {
      occupancy: occ,
      table: comandaTable(occ, floor.data?.zones ?? []),
    }).then((texts) => {
      if (!live) return;
      if (texts) setQrTexts(texts);
      else
        setQrError(
          'Este celular todavía no tiene la llave de los QR: ábrelo una vez con conexión. Mientras tanto, usa la comanda impresa.',
        );
    });
    return () => {
      live = false;
    };
  }, [qrOrder, occupancy.data, floor.data]);

  const error = actionError(
    move.error ??
      merge.error ??
      transfer.error ??
      guests.error ??
      deliver.error ??
      cancelItem.error,
  );

  const back = (
    <Link to="/mesero" className="flex min-h-12 items-center gap-2 self-start font-semibold">
      <ArrowLeft aria-hidden className="size-5" /> Mesas
    </Link>
  );

  if (occupancy.isPending) {
    // Sin conexión y sin copia en este celular: no hay nada que mostrar todavía
    if (occupancy.fetchStatus === 'paused')
      return (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
          {back}
          <p role="status" className="text-base">
            Sin conexión: esta mesa no se había abierto en este celular. Se verá al volver la
            conexión.
          </p>
        </div>
      );
    return <p className="text-base text-secondary">Cargando…</p>;
  }
  if (occupancy.isError) {
    const forbidden =
      occupancy.error instanceof ApiError && occupancy.error.code === 'AUTHORIZATION_REQUIRED';
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        {back}
        <p role="alert" className="text-base">
          {forbidden ? 'Esta mesa la atiende otro mesero.' : 'No se pudo cargar la mesa.'}
        </p>
      </div>
    );
  }

  const occ = occupancy.data;
  const tables = floor.data?.zones.flatMap((z) => z.tables) ?? [];
  const title = occupancyTitle(occ, tables);
  // Regla "a cargo" (Docs/09 §6.1): sin conexión, la mesa de otro dispositivo es de solo lectura
  const othersOffline = connection === 'offline' && occ.ownerDeviceId !== device?.deviceId;
  const isOpen = occ.status === 'ABIERTA' && !othersOffline;
  const done = (outcome: { status: 'applied' | 'queued' }) => {
    setDialog(null);
    setNotice(outcome.status === 'queued' ? QUEUED_MESSAGE : null);
  };
  const reset = () => {
    for (const m of [move, merge, transfer, guests, deliver, cancelItem]) m.reset();
    setNotice(null);
  };
  const openDialog = (d: Dialog) => {
    reset();
    setDialog(d);
  };

  const freeTables = tables.filter((t) => t.status === 'LIBRE');
  const mergeable = tables.filter(
    (t): t is FloorTable & { occupancy: NonNullable<FloorTable['occupancy']> } =>
      t.status === 'OCUPADA' && t.occupancy !== null && t.occupancy.id !== occ.id,
  );

  const billRows = bills.data ?? occ.bills;
  const unpaid = billRows.filter((b) => b.status === 'ABIERTA' || b.status === 'PRECUENTA');
  const pendingTotal = sumMoney(unpaid.map((b) => b.total));
  const minutes = elapsedMinutes(occ.openedAt, now);

  return (
    <div
      className={cx(
        'mx-auto grid w-full max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start',
        isOpen && 'pb-28',
      )}
    >
      <div className="flex flex-col gap-3 lg:col-span-2">
        {back}
        <header className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-bold">{title}</h2>
            {occ.status !== 'ABIERTA' && (
              <Badge>{occ.status === 'FUSIONADA' ? 'Unida a otra mesa' : 'Cerrada'}</Badge>
            )}
          </div>
          <p className="text-base text-secondary tabular">
            <Clock aria-hidden className="mr-1 inline size-4 align-[-2px]" />
            Abierta a las {formatTime(occ.openedAt, regional)} (
            {minutes < 1 ? 'recién' : `hace ${elapsedLabel(minutes)}`}) · Atiende {occ.waiterName}
            {occ.customerPhone ? ` · Tel. ${occ.customerPhone}` : ''}
          </p>
        </header>
        {othersOffline && occ.status === 'ABIERTA' && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-md bg-warning p-3 text-base text-primary"
          >
            <Info aria-hidden className="mt-0.5 size-5 shrink-0" />
            <span>
              Sin conexión: esta mesa está a cargo de otro dispositivo. Se ve como estaba la última
              vez y no se puede cambiar desde aquí; pídele a {occ.waiterName} que la atienda.
            </span>
          </p>
        )}
        {notice && (notice !== QUEUED_MESSAGE || queue.pending.length > 0) && (
          <p role="status" className="flex items-start gap-2 rounded-md bg-surface p-3 text-base">
            <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-secondary" />
            <span>{notice}</span>
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 text-base">
            <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
            <span>{error}</span>
          </p>
        )}
      </div>

      <Card className="flex flex-col gap-4 lg:col-start-2 lg:row-start-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-base font-semibold">Por cobrar</span>
          <span className="text-2xl font-bold tabular">{formatMoney(pendingTotal, regional)}</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-accent pt-4">
          {isOpen ? (
            // − y + en el mismo lugar, y el número se puede escribir (Docs/18 §6b)
            <InlineGuests
              key={occ.version}
              value={occ.guests}
              onSave={(n) =>
                authorized.run(
                  guests,
                  { id: occ.id, guests: n, version: occ.version },
                  `Cambiar a ${n} comensales`,
                  { onDone: done },
                )
              }
            />
          ) : (
            <div className="flex flex-col">
              <span className="text-sm font-semibold">Comensales</span>
              <span className="text-2xl font-bold tabular">{occ.guests}</span>
            </div>
          )}
          {guests.isPending && <span className="text-sm">Guardando…</span>}
        </div>
      </Card>

      <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-span-2 lg:row-start-2">
        <section className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">Pedidos</h3>
          {orders.isPending && <p className="text-base text-secondary">Cargando pedidos…</p>}
          {orders.data && (
            <OrderList
              orders={orders.data}
              delivering={deliver.isPending ? (deliver.variables?.orderId ?? null) : null}
              kitchenDisplay={floor.data?.kitchenDisplay ?? true}
              onDeliver={(o) => {
                reset();
                authorized.run(
                  deliver,
                  { orderId: o.id, label: `Entregar ronda ${o.roundNumber} de ${title}` },
                  `Entregar la ronda ${o.roundNumber} de ${title}`,
                  {
                    onDone: (outcome) => {
                      // Entregado: se quita el aviso de "listo" (también sin conexión)
                      readyAlerts.remove(o.id);
                      done(outcome);
                    },
                  },
                );
              }}
              onShowQr={(o) => setQrOrder(o)}
              onPrint={(o) =>
                printOrderComanda(o, {
                  occupancy: occ,
                  table: comandaTable(occ, floor.data?.zones ?? []),
                  regional,
                  print: printComanda,
                })
              }
              onCancelItem={
                isOpen
                  ? (item) => {
                      reset();
                      setCancelling(item);
                    }
                  : undefined
              }
            />
          )}
        </section>
        <QrShowDialog
          open={qrOrder !== null}
          onClose={() => setQrOrder(null)}
          title={qrOrder ? `Ronda ${qrOrder.roundNumber} para cocina` : 'Comanda para cocina'}
          description="Sin conexión, cocina no recibe el pedido sola: muéstrale este código a la pantalla de cocina."
          texts={qrTexts}
          error={qrError}
        />
        <CancelItemDialog
          item={cancelling}
          loading={cancelItem.isPending}
          onClose={() => setCancelling(null)}
          onConfirm={({ reasonId, note }) => {
            const item = cancelling!;
            const label = `Cancelar ${item.quantity} × ${item.productName}`;
            authorized.run(cancelItem, { itemId: item.id, label, reasonId, note }, label, {
              onDone: (outcome) => {
                setCancelling(null);
                done(outcome);
                // Comanda de cancelación (Docs/11 §4.1)
                printCancellation(
                  {
                    order: orders.data?.find((o) => o.items.some((i) => i.id === item.id)),
                    item,
                    reason: reasons.data?.find((r) => r.id === reasonId)?.name ?? '—',
                    cancelledBy: session?.user.fullName ?? occ.waiterName,
                  },
                  {
                    occupancy: occ,
                    table: comandaTable(occ, floor.data?.zones ?? []),
                    regional,
                    print: printComanda,
                  },
                );
              },
              onError: () => setCancelling(null),
            });
          }}
        />
      </div>

      <div className="flex flex-col gap-6 lg:col-start-2 lg:row-start-3">
        <section className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">Cuentas</h3>
          <ul className="flex flex-col divide-y divide-accent rounded-md border border-accent">
            {billRows.map((b) => (
              <li key={b.id} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold">{b.name}</span>
                  <Badge
                    tone={
                      b.status === 'PAGADA'
                        ? 'success'
                        : b.status === 'PRECUENTA'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {b.status === 'ABIERTA'
                      ? 'Abierta'
                      : b.status === 'PRECUENTA'
                        ? 'Pre-cuenta'
                        : b.status === 'PAGADA'
                          ? 'Pagada'
                          : b.status}
                  </Badge>
                </span>
                <span className="shrink-0 text-base font-semibold tabular">
                  {formatMoney(b.total, regional)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">Acciones de la mesa</h3>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              icon={<Receipt />}
              className="col-span-2"
              onClick={() => void navigate(`/mesero/ocupacion/${occ.id}/cuentas`)}
            >
              Cuentas, pre-cuenta y cobro
            </Button>
            {isOpen && occ.tableId && (
              <Button
                variant="outline"
                icon={<ArrowRightLeft />}
                onClick={() => openDialog('move')}
              >
                Trasladar
              </Button>
            )}
            {isOpen && occ.tableId && (
              <Button variant="outline" icon={<Link2 />} onClick={() => openDialog('merge')}>
                Unir mesa
              </Button>
            )}
            {/* Sin table.transfer_waiter, el servidor pide la 🔑 de un gerente */}
            {isOpen && (
              <Button
                variant="outline"
                icon={<UserRound />}
                className="col-span-2"
                onClick={() => openDialog('transfer')}
              >
                Transferir a otro mesero
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* La acción principal, abajo y a mano (Docs/18 §6c) */}
      {isOpen && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-accent bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-5xl">
            <Button
              size="lg"
              fullWidth
              icon={<NotebookPen />}
              onClick={() => void navigate(`/mesero/ocupacion/${occ.id}/pedido`)}
            >
              Tomar pedido
            </Button>
          </div>
        </div>
      )}

      <TablePickerDialog
        open={dialog === 'move'}
        title="Trasladar a otra mesa"
        description="Elige una mesa libre. La actual queda libre."
        tables={freeTables}
        emptyText="No hay mesas libres."
        onClose={() => setDialog(null)}
        onPick={(t) =>
          authorized.run(
            move,
            { id: occ.id, targetTableId: t.id, tableName: t.name },
            `Trasladar a la mesa ${t.name}`,
            { onDone: done, onError: () => setDialog(null) },
          )
        }
      />
      <TablePickerDialog
        open={dialog === 'merge'}
        title="Unir otra mesa"
        description="Sus cuentas y comensales pasan a esta mesa."
        tables={mergeable}
        emptyText="No hay otras mesas ocupadas."
        onClose={() => setDialog(null)}
        onPick={(t) =>
          authorized.run(
            merge,
            { id: occ.id, sourceOccupancyId: t.occupancy!.id, tableName: t.name },
            `Unir la mesa ${t.name}`,
            { onDone: done, onError: () => setDialog(null) },
          )
        }
      />
      <TransferDialog
        open={dialog === 'transfer'}
        currentWaiterId={occ.waiterId}
        loading={transfer.isPending}
        onClose={() => setDialog(null)}
        onSave={(waiterId, waiterName) =>
          authorized.run(
            transfer,
            { id: occ.id, waiterId, waiterName },
            `Transferir a ${waiterName}`,
            { onDone: done, onError: () => setDialog(null) },
          )
        }
      />
      {authorized.dialog}
    </div>
  );
}

/** Espera a que el mesero deje de tocar + o − para mandar un solo cambio. */
const GUESTS_SAVE_MS = 800;

function InlineGuests({ value, onSave }: { value: number; onSave: (guests: number) => void }) {
  const [draft, setDraft] = useState(value);
  // onSave cambia en cada render: se lee el último desde una referencia
  const save = useRef(onSave);
  const pending = useRef<number | null>(null);
  useEffect(() => {
    save.current = onSave;
  });
  useEffect(() => {
    if (draft === value) {
      pending.current = null;
      return;
    }
    pending.current = draft;
    const timer = setTimeout(() => {
      pending.current = null;
      save.current(draft);
    }, GUESTS_SAVE_MS);
    return () => clearTimeout(timer);
  }, [draft, value]);
  // Si sale de la pantalla antes de que pase la espera, el cambio se guarda igual
  useEffect(
    () => () => {
      if (pending.current !== null) save.current(pending.current);
    },
    [],
  );
  return <GuestsStepper value={draft} onChange={setDraft} />;
}

function TransferDialog({
  open,
  currentWaiterId,
  loading,
  onClose,
  onSave,
}: {
  open: boolean;
  currentWaiterId: string;
  loading: boolean;
  onClose: () => void;
  onSave: (waiterId: string, waiterName: string) => void;
}) {
  const users = useBranchUsers();
  const options = (users.data ?? []).filter((u) => u.id !== currentWaiterId);
  const [waiterId, setWaiterId] = useState('');
  const chosen = options.find((u) => u.id === waiterId);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Transferir a otro mesero"
      description="El nuevo mesero recibe los avisos de esta mesa."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={loading}
            disabled={!chosen}
            onClick={() => chosen && onSave(chosen.id, chosen.fullName)}
          >
            Transferir
          </Button>
        </>
      }
    >
      {options.length === 0 ? (
        <p className="text-base">No hay otros meseros con PIN en esta sucursal.</p>
      ) : (
        <Select
          label="Mesero"
          value={waiterId}
          onChange={(e) => setWaiterId(e.target.value)}
          options={[
            { value: '', label: 'Elige un mesero' },
            ...options.map((u) => ({ value: u.id, label: u.fullName })),
          ]}
        />
      )}
    </Modal>
  );
}
