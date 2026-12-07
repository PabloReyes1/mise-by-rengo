// Cobrar una pre-cuenta por QR (Docs/09 §6.2 y §6.5): escanear, cobrar, imprimir el recibo y
// ver los cobros guardados hasta que el servidor los acepte. Dueño: Deniscito.
import { qrPrecuentaSchema, type QrPrecuenta } from '@mise/shared/contracts/sync';
import { fromCents, toCents } from '@mise/shared/domain/billing';
import { CircleAlert, QrCode, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { usePublicConfig, useRegional, useTicketPrinter } from '../../../core/config/index.js';
import { formatDateTime, formatMoney, toMoney } from '../../../core/format/index.js';
import { QrScanDialog } from '../../../core/offline/index.js';
import { reciboDocument } from '../../../core/print/index.js';
import { useSession } from '../../../core/session/index.js';
import { Badge, Button, Modal, Select, TextInput } from '../../../core/ui/index.js';
import {
  newPaymentId,
  usePaymentMethods,
  useQrPrechecks,
  type QrPrecheck,
} from '../api/qr-precheck-api.js';

const STATUS: Record<
  QrPrecheck['status'],
  { label: string; tone: 'warning' | 'error' | 'neutral' }
> = {
  ESPERANDO: { label: 'Por subir', tone: 'warning' },
  ENVIADO_GERENTE: { label: 'Con el gerente', tone: 'neutral' },
  RECHAZADO: { label: 'Rechazado', tone: 'error' },
};

/**
 * Botón "Cobrar pre-cuenta QR" con el escáner y el cobro. En línea va en el encabezado de la caja;
 * sin conexión, dentro del bloque que lo explica (Docs/18 §6c, Caja).
 */
export function QrPrecheckButton({
  cashRegisterId,
  prominent = false,
}: {
  cashRegisterId: string;
  prominent?: boolean;
}) {
  const prechecks = useQrPrechecks();
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<QrPrecuenta | null>(null);
  return (
    <>
      <Button
        variant={prominent ? 'primary' : 'outline'}
        size={prominent ? 'lg' : 'md'}
        icon={<QrCode />}
        onClick={() => setScanning(true)}
      >
        {prominent ? (
          'Cobrar pre-cuenta QR'
        ) : (
          <>
            <span className="sm:hidden">Cobrar QR</span>
            <span className="hidden sm:inline">Cobrar pre-cuenta QR</span>
          </>
        )}
      </Button>
      <QrScanDialog
        open={scanning}
        onClose={() => setScanning(false)}
        title="Cobrar pre-cuenta"
        kind="P"
        onPayload={(payload) => {
          const p = qrPrecuentaSchema.parse(payload);
          if (prechecks.list.some((x) => x.payload.bill.id === p.bill.id)) {
            throw new Error('Esta pre-cuenta ya se cobró en esta caja.');
          }
          setScanned(p);
        }}
      />
      <PayQrDialog
        precheck={scanned}
        onClose={() => setScanned(null)}
        onPaid={async (payment) => {
          await prechecks.add({ payload: scanned!, payment, cashRegisterId });
          setScanned(null);
        }}
      />
    </>
  );
}

/** Sin conexión: la caja no ve las cuentas de los meseros; el QR es la forma de cobrar. */
export function QrOfflinePanel({ cashRegisterId }: { cashRegisterId: string }) {
  return (
    <section
      aria-labelledby="qr-offline-title"
      className="flex flex-col gap-3 rounded-md border-2 border-primary bg-background p-4"
    >
      <h3 id="qr-offline-title" className="flex items-center gap-2 text-lg font-bold">
        <WifiOff aria-hidden className="size-5 shrink-0" />
        Sin conexión: cobra con el QR de la pre-cuenta
      </h3>
      <p className="text-base">
        La caja no ve las cuentas de los meseros mientras no hay internet. Pide al mesero la
        pre-cuenta impresa y escanea su QR para cobrarla. El cobro se sube solo cuando vuelva la
        conexión.
      </p>
      <div>
        <QrPrecheckButton cashRegisterId={cashRegisterId} prominent />
      </div>
      <QrPrecheckList />
    </section>
  );
}

/** Cobros por QR guardados en esta caja hasta que el servidor los acepte. */
export function QrPrecheckList({ title }: { title?: string }) {
  const regional = useRegional();
  const prechecks = useQrPrechecks();
  if (prechecks.list.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      {title && <h3 className="text-lg font-bold">{title}</h3>}
      <ul className="flex flex-col divide-y divide-accent border-y border-accent">
        {prechecks.list.map((p) => {
          const st = STATUS[p.status];
          return (
            <li key={p.payload.bill.id} className="flex flex-col gap-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {p.payload.bill.where} · {p.payload.bill.name}
                </span>
                <Badge tone={st.tone}>{st.label}</Badge>
              </div>
              <span className="text-sm text-secondary">
                {p.payment.methodName}{' '}
                <span className="tabular">{formatMoney(p.payment.amount, regional)}</span> ·{' '}
                {formatDateTime(p.paidAt, regional)}
              </span>
              {p.error && (
                <span className="flex items-start gap-1.5 text-sm">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-error" />
                  {p.error}
                </span>
              )}
              {p.status !== 'ESPERANDO' && (
                <Button
                  variant="outline"
                  className="self-start"
                  onClick={() => void prechecks.dismiss(p.payload.bill.id)}
                >
                  Quitar de la lista
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PayQrDialog({
  precheck,
  onClose,
  onPaid,
}: {
  precheck: QrPrecuenta | null;
  onClose: () => void;
  onPaid: (payment: QrPrecheck['payment']) => Promise<void>;
}) {
  const regional = useRegional();
  const config = usePublicConfig();
  const session = useSession();
  const methods = usePaymentMethods();
  const printReceipt = useTicketPrinter('RECIBO');
  const [methodId, setMethodId] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const list = methods.data ?? [];
  const method = list.find((m) => m.id === methodId) ?? list[0];
  const bill = precheck?.bill;
  const total = bill?.total ?? '0.00';
  const given = method?.givesChange && tendered ? toMoney(tendered) : null;
  const change = given ? toCents(given) - toCents(total) : 0;
  const problem = !method
    ? 'Esta caja no tiene los métodos de pago guardados: ábrela una vez con conexión.'
    : method.requiresReference && !reference.trim()
      ? `${method.name} pide referencia`
      : method.givesChange && tendered && (!given || change < 0)
        ? 'El efectivo recibido no alcanza'
        : null;

  const close = () => {
    setTendered('');
    setReference('');
    setMethodId('');
    onClose();
  };

  const pay = async () => {
    if (!bill || !method || problem) return;
    setSaving(true);
    const payment = {
      id: newPaymentId(),
      methodId: method.id,
      methodName: method.name,
      amount: total,
      ...(given ? { tendered: given } : {}),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
    };
    try {
      await onPaid(payment);
      // Recibo provisional: el folio lo da el servidor al subir el cobro
      void printReceipt(
        reciboDocument({
          restaurant: config.data?.tradeName ?? '',
          folio: 'SIN CONEXIÓN',
          paidAt: formatDateTime(new Date().toISOString(), regional),
          where: bill.where,
          cashier: session?.user.fullName ?? '',
          waiter: bill.waiterName,
          customer: 'CF',
          items: bill.items.map((i) => ({
            quantity: i.quantity,
            name: i.name,
            amount: formatMoney(i.lineTotal, regional),
          })),
          subtotal: formatMoney(bill.subtotal, regional),
          discount: bill.discount !== '0.00' ? formatMoney(bill.discount, regional) : null,
          tip: null,
          total: formatMoney(total, regional),
          payments: [
            {
              label: payment.reference ? `${method.name} (Ref. ${payment.reference})` : method.name,
              amount: formatMoney(total, regional),
            },
          ],
          cash: given
            ? {
                tendered: formatMoney(given, regional),
                change: formatMoney(fromCents(change), regional),
              }
            : null,
          reprint: false,
          legend: 'Cobrado sin conexión. Este documento no es una factura.',
        }),
      );
      close();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={precheck !== null}
      onClose={close}
      title={bill ? `Cobrar ${bill.where} · ${bill.name}` : 'Cobrar pre-cuenta'}
      description={bill ? `Mesero: ${bill.waiterName}` : undefined}
      actions={
        <>
          <Button variant="secondary" onClick={close}>
            Cancelar
          </Button>
          <Button loading={saving} disabled={!!problem} onClick={() => void pay()}>
            Cobrar {formatMoney(total, regional)}
          </Button>
        </>
      }
    >
      {bill && (
        <div className="flex flex-col gap-4">
          <ul className="flex flex-col divide-y divide-accent border-y border-accent">
            {bill.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-1 text-base">
                <span>
                  <span className="font-semibold tabular">{i.quantity} ×</span> {i.name}
                  {i.detail && <span className="block text-sm text-secondary">{i.detail}</span>}
                </span>
                <span className="tabular">{formatMoney(i.lineTotal, regional)}</span>
              </li>
            ))}
          </ul>
          {bill.discount !== '0.00' && (
            <p className="flex justify-between text-base">
              <span>Descuento</span>
              <span className="tabular">-{formatMoney(bill.discount, regional)}</span>
            </p>
          )}
          <p className="flex justify-between text-lg font-bold">
            <span>Total</span>
            <span className="tabular">{formatMoney(total, regional)}</span>
          </p>
          {list.length > 0 && (
            <Select
              label="Método de pago"
              value={method?.id ?? ''}
              options={list.map((m) => ({ value: m.id, label: m.name }))}
              onChange={(e) => setMethodId(e.target.value)}
            />
          )}
          {method?.givesChange && (
            <TextInput
              label="Recibido"
              inputMode="decimal"
              value={tendered}
              onChange={(e) => setTendered(e.target.value)}
              hint={
                given && change >= 0
                  ? `Cambio: ${formatMoney(fromCents(change), regional)}`
                  : undefined
              }
            />
          )}
          {method?.requiresReference && (
            <TextInput
              label="Referencia"
              value={reference}
              maxLength={60}
              onChange={(e) => setReference(e.target.value)}
            />
          )}
          {problem && (
            <p role="alert" className="flex items-start gap-2 text-base">
              <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
              {problem}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
