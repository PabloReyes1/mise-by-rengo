// Caja (Docs/05 paso 1, H3 #18): abrir turno (solo con conexión, PA-042), resumen del turno y
// retiros/depósitos con motivo (🔑 si hace falta), cobro (#19) y corte (#20).
// Reasignado a Deniscito (doc 17 §3.1).
// Rediseño 2026-12-06 (Docs/18 §6c, Caja): en ≥ 1024 px dos columnas, a la izquierda "Por cobrar"
// (la tarea principal) y a la derecha el turno y sus movimientos; en celular, una columna con
// "Por cobrar" primero (o "Abrir turno" si no hay turno). "Pagadas hoy" va plegada.
import type { CashMovement, CashRegister, ShiftDetail } from '@mise/shared/contracts/cash';
import type { Occupancy } from '@mise/shared/contracts/floor';
import { newId } from '@mise/shared/domain/ids';
import type { ShiftReport } from '@mise/shared/contracts/cash';
import {
  AlarmClock,
  ArrowDownToLine,
  ArrowUpFromLine,
  Calculator,
  CircleAlert,
  CircleCheck,
  Clock,
  Inbox,
  LockOpen,
  NotebookPen,
  Printer,
  ReceiptText,
  WalletCards,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../../core/api/index.js';
import { usePublicConfig, useRegional, useTicketPrinter } from '../../../core/config/index.js';
import { formatDateTime, formatMoney, formatTime, toMoney } from '../../../core/format/index.js';
import { movimientoDocument } from '../../../core/print/index.js';
import { useConnectivity } from '../../../core/offline/index.js';
import {
  authorizationRequired,
  hasPermission,
  useAuthorizationPrompt,
  useSession,
} from '../../../core/session/index.js';
import {
  Badge,
  Button,
  Card,
  cx,
  elapsedLabel,
  elapsedLevel,
  elapsedMinutes,
  Modal,
  Select,
  TextInput,
  useNow,
} from '../../../core/ui/index.js';
import { CloseShiftDialog } from '../components/CloseShiftDialog.js';
import { PaperCaptureDialog } from '../components/PaperCaptureDialog.js';
import { QrOfflinePanel, QrPrecheckButton, QrPrecheckList } from '../components/QrPrechecks.js';
import { useQrPrechecks } from '../api/qr-precheck-api.js';
import { localExpected, localStartReport } from '../hooks/provisional-close.js';
import { PaidToday, ReopenedBills } from '../components/TodayBills.js';
import { useBrowserOnline } from '../hooks/use-online.js';
import { askedForBill, pendingSum, pendingTotal, sortToCharge } from '../hooks/caja-view.js';
import {
  useAddMovement,
  useCashReasons,
  useCashRegisters,
  useFloorNames,
  useOpenOccupancies,
  useOpenShift,
  useShift,
  useStartClose,
  type MovementInput,
} from '../api/cash-api.js';

/** Umbrales de tiempo de una mesa abierta (Docs/18 §6c: aviso 60 min, alerta 90 min; SC-76). */
const TABLE_WARN_MIN = 60;
const TABLE_LATE_MIN = 90;

/** Comprobante de retiro o depósito (Docs/11 §4.5): al registrarlo y al reimprimir. */
function usePrintMovement(registerName: string) {
  const regional = useRegional();
  const config = usePublicConfig();
  const print = useTicketPrinter('MOVIMIENTO');
  return (m: CashMovement, reprint: boolean) => {
    if (m.type !== 'RETIRO' && m.type !== 'DEPOSITO') return;
    void print(
      movimientoDocument({
        restaurant: config.data?.tradeName ?? '',
        register: registerName,
        type: m.type,
        amount: formatMoney(m.amount, regional),
        at: formatDateTime(m.at, regional),
        reason: m.reasonName,
        note: m.note,
        user: m.userName,
        authorizedBy: m.authorizedByName,
        reprint,
      }),
    );
  };
}

const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : e ? 'No se pudo completar' : null;

/** Mensaje de error: ícono error + texto primary (Docs/18 §4.1). */
function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border-2 border-error bg-background px-4 py-3 text-base"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
      <span>{children}</span>
    </p>
  );
}

export function CajaPage() {
  const registers = useCashRegisters();
  const [chosen, setChosen] = useState<string | null>(null);
  const connection = useConnectivity();
  const session = useSession();
  const [capturing, setCapturing] = useState(false);
  if (registers.isPending) return <p className="text-base text-secondary">Cargando cajas…</p>;
  if (!registers.data?.length)
    return (
      <p role="alert">Esta sucursal no tiene cajas activas. Créalas en Configuración › Cajas.</p>
    );
  const register = registers.data.find((r) => r.id === chosen) ?? registers.data[0]!;
  const shiftOpen = Boolean(register.openShift);
  const offline = connection === 'offline';
  const canCapturePaper =
    hasPermission(session, 'payment.register') && hasPermission(session, 'table.view_all');

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <h2 className="text-2xl font-bold">Caja</h2>
          {registers.data.length > 1 ? (
            <Select
              label="Caja"
              value={register.id}
              options={registers.data.map((r) => ({
                value: r.id,
                label: r.name + (r.isMain ? ' (principal)' : ''),
              }))}
              onChange={(e) => setChosen(e.target.value)}
            />
          ) : (
            <span className="pb-0.5 text-base text-secondary">{register.name}</span>
          )}
        </div>
        {shiftOpen && (
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
            {/* En línea, el QR es un botón; sin conexión se destaca abajo (Docs/18 §6c) */}
            {!offline && <QrPrecheckButton cashRegisterId={register.id} />}
            {/* Comandas del talonario de papel, al volver el sistema (Docs/09 §10.2) */}
            {canCapturePaper && (
              <Button
                variant="outline"
                icon={<NotebookPen />}
                disabled={offline}
                onClick={() => setCapturing(true)}
              >
                {offline ? (
                  'Papel: requiere conexión'
                ) : (
                  <>
                    <span className="sm:hidden">Papel</span>
                    <span className="hidden sm:inline">Capturar comanda de papel</span>
                  </>
                )}
              </Button>
            )}
          </div>
        )}
      </header>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {shiftOpen && offline && <QrOfflinePanel cashRegisterId={register.id} />}
          <OpenTables cashRegisterId={register.id} shiftOpen={shiftOpen} />
          <ReopenedBills cashRegisterId={register.id} />
          {shiftOpen && !offline && <QrPrecheckList title="Cobros por QR sin subir" />}
          <PaidToday cashRegisterId={register.id} />
        </div>
        {/* Sin turno, abrirlo es lo primero también en celular */}
        <aside
          aria-label="Turno de caja"
          className={cx(
            'flex min-w-0 flex-col gap-6 lg:sticky lg:top-20',
            !shiftOpen && 'order-first lg:order-none',
          )}
        >
          {register.openShift ? (
            <ShiftView register={register} />
          ) : (
            <OpenShift register={register} />
          )}
        </aside>
      </div>
      {shiftOpen && (
        <PaperCaptureDialog
          open={capturing}
          onClose={() => setCapturing(false)}
          cashRegisterId={register.id}
        />
      )}
    </div>
  );
}

function OpenShift({ register }: { register: CashRegister }) {
  const regional = useRegional();
  const online = useBrowserOnline();
  const open = useOpenShift();
  const fixed = register.openingFloatMode === 'FIJO';
  const [amount, setAmount] = useState(register.suggestedFloat ?? '');
  const value = fixed ? register.openingFloatAmount : toMoney(amount);
  return (
    <Card className="flex flex-col gap-4 border-2 border-primary bg-background">
      <div className="flex flex-col gap-1">
        <h3 className="flex items-center gap-2 text-xl font-bold">
          <LockOpen aria-hidden className="size-6 shrink-0" />
          Abrir turno · {register.name}
        </h3>
        <p className="text-base text-secondary">
          No hay turno abierto. Ábrelo para cobrar en efectivo, registrar retiros y hacer el corte.
        </p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (online && value) open.mutate({ cashRegisterId: register.id, openingFloat: value });
        }}
      >
        {fixed ? (
          <p className="flex items-baseline justify-between gap-3 text-base">
            <span>Fondo inicial fijo</span>
            <span className="text-xl font-bold tabular">
              {formatMoney(register.openingFloatAmount, regional)}
            </span>
          </p>
        ) : (
          <TextInput
            label="Fondo inicial (efectivo en el cajón)"
            hint={register.suggestedFloat ? 'Sugerido: lo que quedó en el último corte' : undefined}
            inputMode="decimal"
            value={amount}
            error={amount && !value ? 'Escribe un monto, ej. 500 o 500.50' : undefined}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
        {errorText(open.error) && <ErrorBox>{errorText(open.error)}</ErrorBox>}
        <Button
          type="submit"
          size="lg"
          fullWidth
          icon={<LockOpen />}
          disabled={!online || !value}
          loading={open.isPending}
        >
          {online ? 'Abrir turno' : 'Requiere conexión'}
        </Button>
        {!online && (
          <p className="text-sm text-secondary">
            Abrir turno necesita internet (el servidor guarda el fondo). Mientras tanto se puede
            cobrar con tarjeta u otros métodos.
          </p>
        )}
      </form>
    </Card>
  );
}

function ShiftView({ register }: { register: CashRegister }) {
  const regional = useRegional();
  const summary = register.openShift!;
  const shift = useShift(summary.id);
  const [moving, setMoving] = useState<'RETIRO' | 'DEPOSITO' | null>(null);
  const startClose = useStartClose();
  const [closing, setClosing] = useState<ShiftReport | null>(null);
  const connection = useConnectivity();
  const session = useSession();
  const prechecks = useQrPrechecks();
  // Motivos cargados de antemano: sin conexión el retiro o depósito los necesita
  useCashReasons('CASH_WITHDRAWAL');
  useCashReasons('CASH_DEPOSIT');
  const printMovement = usePrintMovement(register.name);
  const data = shift.data ?? { ...summary, movements: [] };
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3 py-1.5">
      <dt>{label}</dt>
      <dd className="tabular">{value}</dd>
    </div>
  );
  return (
    <>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">Turno · {register.name}</h3>
          <Badge tone="success">
            <span className="inline-flex items-center gap-1">
              <CircleCheck aria-hidden className="size-3.5" />
              Turno abierto
            </span>
          </Badge>
        </div>
        <p className="-mt-2 text-sm text-primary">
          Abrió {data.openedByName} · {formatDateTime(data.openedAt, regional)}
        </p>
        <dl className="flex flex-col divide-y divide-accent text-base">
          {row('Fondo inicial', formatMoney(data.openingFloat, regional))}
          {row('Cobros en efectivo', formatMoney(data.cashSalesTotal, regional))}
          {row('Depósitos', formatMoney(data.depositsTotal, regional))}
          {row('Retiros', `-${formatMoney(data.withdrawalsTotal, regional)}`)}
        </dl>
        <div className="flex flex-col gap-0.5 rounded-md bg-background px-3 py-2">
          <span className="text-sm font-semibold">Efectivo esperado en el cajón</span>
          {data.expectedCash !== null ? (
            <span className="text-2xl font-bold tabular">
              {formatMoney(data.expectedCash, regional)}
            </span>
          ) : (
            <span className="text-base">Se ve al contar (corte a ciegas)</span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" icon={<ArrowUpFromLine />} onClick={() => setMoving('RETIRO')}>
            Retiro
          </Button>
          <Button
            variant="outline"
            icon={<ArrowDownToLine />}
            onClick={() => setMoving('DEPOSITO')}
          >
            Depósito
          </Button>
        </div>
        {errorText(startClose.error) && <ErrorBox>{errorText(startClose.error)}</ErrorBox>}
        <Button
          variant="secondary"
          size="lg"
          fullWidth
          icon={<Calculator />}
          loading={startClose.isPending}
          onClick={() => {
            if (connection !== 'offline') {
              startClose.mutate(summary.id, { onSuccess: setClosing });
              return;
            }
            // Sin conexión: corte provisional con lo que conoce esta caja (PA-042)
            const qrCash = prechecks.list
              .filter(
                (p) =>
                  p.status === 'ESPERANDO' &&
                  p.cashRegisterId === register.id &&
                  p.payment.tendered !== undefined,
              )
              .map((p) => p.payment.amount);
            const expected = localExpected(data, qrCash);
            setClosing(
              localStartReport(
                register.name,
                data,
                expected,
                hasPermission(session, 'cash.view_expected'),
              ),
            );
          }}
        >
          {connection === 'offline' ? 'Hacer corte provisional' : 'Hacer corte'}
        </Button>
      </Card>

      <section aria-labelledby="movimientos-title" className="flex flex-col gap-2">
        <h3 id="movimientos-title" className="text-lg font-bold">
          Movimientos del turno
        </h3>
        {data.movements.length === 0 ? (
          <p className="text-base text-secondary">
            Sin retiros ni depósitos. Usa “Retiro” o “Depósito” cuando saques o metas efectivo al
            cajón.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-accent border-y border-accent">
            {data.movements.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">
                    {m.type === 'RETIRO'
                      ? 'Retiro'
                      : m.type === 'DEPOSITO'
                        ? 'Depósito'
                        : 'Reverso por reapertura'}
                    {m.reasonName ? ` · ${m.reasonName}` : ''}
                  </span>
                  <span className="text-sm text-secondary">
                    {formatTime(m.at, regional)} · {m.userName}
                    {m.note ? ` · ${m.note}` : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-semibold tabular">
                    {m.type === 'DEPOSITO' ? '+' : '-'}
                    {formatMoney(m.amount, regional)}
                  </span>
                  {m.type !== 'REVERSO_REAPERTURA' && (
                    <Button
                      variant="outline"
                      className="w-12 px-0!"
                      icon={<Printer />}
                      title="Reimprimir comprobante"
                      aria-label={`Reimprimir comprobante de ${m.type === 'RETIRO' ? 'retiro' : 'depósito'}`}
                      onClick={() => printMovement(m, true)}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <MovementDialog
        shiftId={summary.id}
        type={moving}
        onClose={() => setMoving(null)}
        onSaved={(m) => printMovement(m, false)}
      />
      <CloseShiftDialog register={register} start={closing} onClose={() => setClosing(null)} />
    </>
  );
}

function MovementDialog({
  shiftId,
  type,
  onClose,
  onSaved,
}: {
  shiftId: string;
  type: 'RETIRO' | 'DEPOSITO' | null;
  onClose: () => void;
  onSaved: (movement: CashMovement) => void;
}) {
  return (
    <Modal
      open={type !== null}
      onClose={onClose}
      title={type === 'RETIRO' ? 'Retiro de efectivo' : 'Depósito de efectivo'}
    >
      {type && (
        <MovementForm
          key={type}
          shiftId={shiftId}
          type={type}
          onDone={(shift, id) => {
            const saved = shift.movements.find((m) => m.id === id);
            if (saved) onSaved(saved);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

function MovementForm({
  shiftId,
  type,
  onDone,
}: {
  shiftId: string;
  type: 'RETIRO' | 'DEPOSITO';
  onDone: (shift: ShiftDetail, movementId: string) => void;
}) {
  const reasons = useCashReasons(type === 'RETIRO' ? 'CASH_WITHDRAWAL' : 'CASH_DEPOSIT');
  const add = useAddMovement();
  const { prompt, dialog } = useAuthorizationPrompt();
  const [amount, setAmount] = useState('');
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const value = toMoney(amount);
  const valid = value && Number(value) > 0 && reasonId;

  const submit = () => {
    if (!valid) return;
    // El mismo id también si se repite con 🔑: el servidor no lo duplica
    const input: MovementInput & { id: string } = {
      id: newId(),
      shiftId,
      type,
      amount: value,
      reasonId,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const reasonName = reasons.data?.find((r) => r.id === reasonId)?.name;
    add.mutate(reasonName ? { ...input, reasonName } : input, {
      onSuccess: (shift) => onDone(shift, input.id),
      onError: (error) => {
        const permission = authorizationRequired(error);
        if (!permission) return;
        add.reset();
        prompt(
          {
            permission,
            actionLabel: type === 'RETIRO' ? 'Retiro de efectivo' : 'Depósito de efectivo',
          },
          async (authorization) => {
            onDone(await add.mutateAsync({ ...input, authorization }), input.id);
          },
        );
      },
    });
  };

  return (
    <>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextInput
          label="Monto"
          inputMode="decimal"
          value={amount}
          error={amount && !value ? 'Escribe un monto, ej. 150 o 150.50' : undefined}
          onChange={(e) => setAmount(e.target.value)}
        />
        <Select
          label="Motivo"
          value={reasonId}
          options={[
            { value: '', label: 'Elige el motivo' },
            ...(reasons.data ?? []).map((r) => ({ value: r.id, label: r.name })),
          ]}
          onChange={(e) => setReasonId(e.target.value)}
        />
        <TextInput
          label="Nota (opcional)"
          value={note}
          maxLength={140}
          onChange={(e) => setNote(e.target.value)}
        />
        {errorText(add.error) && <ErrorBox>{errorText(add.error)}</ErrorBox>}
        <Button type="submit" disabled={!valid} loading={add.isPending}>
          {type === 'RETIRO' ? 'Registrar retiro' : 'Registrar depósito'}
        </Button>
      </form>
      {/* Fuera del <form>: dentro, su botón mandaría el formulario de afuera */}
      {dialog}
    </>
  );
}

/** "Mesa 5 + 6", "Para llevar: Juan" o el nombre del cliente. */
function occupancyName(o: Occupancy, floor: Map<string, string>): string {
  if (o.tableId)
    return `Mesa ${[floor.get(o.tableId) ?? '', ...o.mergedTables.map((t) => t.name)].filter(Boolean).join(' + ')}`;
  if (o.orderTypeCode === 'MESA') return o.customerName ?? 'Mesa sin asignar';
  return `Para llevar${o.customerName ? `: ${o.customerName}` : ''}`;
}

/** Tiempo abierto con ícono; desde 60 min con etiqueta de aviso y desde 90 de alerta. */
function Elapsed({ minutes }: { minutes: number }) {
  const level = elapsedLevel(minutes, TABLE_WARN_MIN, TABLE_LATE_MIN);
  const label = elapsedLabel(minutes);
  if (level === 'ok')
    return (
      <span className="inline-flex items-center gap-1">
        <Clock aria-hidden className="size-4 shrink-0" />
        <span className="tabular">{label}</span>
      </span>
    );
  return (
    <Badge tone={level === 'late' ? 'error' : 'warning'}>
      <span className="inline-flex items-center gap-1">
        <AlarmClock aria-hidden className="size-3.5" />
        <span className="tabular">{label}</span>
      </span>
    </Badge>
  );
}

/**
 * Cuentas por cobrar (H3 #19): la caja cobra cualquier mesa abierta (table.view_all) en la misma
 * pantalla de cuentas del mesero (cobro, descuentos, pre-cuenta). Lleva la caja para que el cobro
 * sin efectivo se anote en ella (SC-59). Primero las que pidieron cuenta, luego las más antiguas.
 */
export function OpenTables({
  cashRegisterId,
  shiftOpen = true,
}: {
  cashRegisterId: string;
  shiftOpen?: boolean;
}) {
  const regional = useRegional();
  const open = useOpenOccupancies();
  const floor = useFloorNames();
  const now = useNow();
  const list = sortToCharge(open.data ?? []);
  const asked = list.filter(askedForBill).length;
  return (
    <section aria-labelledby="por-cobrar-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="por-cobrar-title" className="text-xl font-bold">
          Por cobrar{' '}
          {list.length > 0 && (
            <span className="font-semibold text-secondary tabular">({list.length})</span>
          )}
        </h3>
        {list.length > 0 && (
          <p className="text-base text-secondary">
            {asked > 0 && (
              <>
                <span className="font-semibold text-primary tabular">{asked}</span>{' '}
                {asked === 1 ? 'pidió cuenta' : 'pidieron cuenta'} ·{' '}
              </>
            )}
            Pendiente{' '}
            <span className="font-semibold text-primary tabular">
              {formatMoney(pendingSum(list), regional)}
            </span>
          </p>
        )}
      </div>
      {!shiftOpen && list.length > 0 && (
        <p className="flex items-start gap-2 rounded-md bg-surface px-4 py-3 text-base">
          <WalletCards aria-hidden className="mt-0.5 size-5 shrink-0" />
          Sin turno abierto solo se cobra con tarjeta u otros métodos. Para efectivo, abre el turno.
        </p>
      )}
      {open.isPending && <p className="text-base text-secondary">Cargando mesas…</p>}
      {open.isError && !open.data && (
        <ErrorBox>No se pudieron cargar las mesas abiertas. Se reintenta solo.</ErrorBox>
      )}
      {!open.isPending && !open.isError && list.length === 0 && (
        <div className="flex flex-col items-start gap-1 rounded-md border border-dashed border-accent px-4 py-6">
          <span className="flex items-center gap-2 text-lg font-bold">
            <Inbox aria-hidden className="size-5 shrink-0" />
            Nada por cobrar
          </span>
          <p className="text-base text-secondary">
            Cuando un mesero abra una mesa o una orden para llevar, aparece aquí con lo que falta
            cobrar.
          </p>
        </div>
      )}
      {list.length > 0 && (
        <ul className="flex flex-col gap-2">
          {list.map((o) => {
            const name = occupancyName(o, floor);
            const pidio = askedForBill(o);
            const pending = pendingTotal(o);
            return (
              <li
                key={o.id}
                className={cx(
                  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-md bg-background p-3 sm:px-4',
                  pidio ? 'border-2 border-primary' : 'border border-accent',
                )}
              >
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold">{name}</span>
                    {pidio && (
                      <Badge tone="warning">
                        <span className="inline-flex items-center gap-1">
                          <ReceiptText aria-hidden className="size-3.5" />
                          Pidió cuenta
                        </span>
                      </Badge>
                    )}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary">
                    <span>{o.waiterName}</span>
                    <span
                      aria-label={`Abierta hace ${elapsedLabel(elapsedMinutes(o.openedAt, now))}, desde las ${formatTime(o.openedAt, regional)}`}
                    >
                      <Elapsed minutes={elapsedMinutes(o.openedAt, now)} />
                    </span>
                    {o.bills.filter((b) => b.status === 'ABIERTA' || b.status === 'PRECUENTA')
                      .length > 1 && (
                      <span>
                        {
                          o.bills.filter((b) => b.status === 'ABIERTA' || b.status === 'PRECUENTA')
                            .length
                        }{' '}
                        cuentas
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <span className="text-xl font-bold tabular">
                    {formatMoney(pending, regional)}
                  </span>
                  <Link
                    to={`/mesero/ocupacion/${o.id}/cuentas`}
                    state={{ cashRegisterId }}
                    aria-label={`Cobrar ${name}`}
                    className={cx(
                      'inline-flex min-h-12 min-w-28 items-center justify-center gap-2 rounded-md px-5 text-base font-bold no-underline',
                      shiftOpen
                        ? 'bg-primary text-white hover:bg-primary/90'
                        : 'border border-secondary bg-background text-secondary hover:bg-surface',
                    )}
                  >
                    Cobrar
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
