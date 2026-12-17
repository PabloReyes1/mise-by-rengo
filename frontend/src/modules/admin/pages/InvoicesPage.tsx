// Administración › Facturas (Docs/22 §5.5): estado de la facturación, bolsón del año, lista de
// facturas con PDF, reintentar, anular, refacturar y nota de crédito, y los periodos de
// contingencia para el aviso a la SAT. Permiso fel.manage; con candado si el plan no trae `fel`.
import type { ContingencyPeriod, InvoiceRow, InvoiceStatus } from '@mise/shared/contracts/fel';
import { FileText, PlugZap, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { useRegional } from '../../../core/config/index.js';
import { formatDateTime, formatMoney, toMoney } from '../../../core/format/index.js';
import {
  Badge,
  Button,
  Card,
  Modal,
  NumberInput,
  Select,
  TextInput,
} from '../../../core/ui/index.js';
import { useContingencies, useFelAction, useFelStatus, useInvoices } from '../api/fel-api.js';
import { PageError, PageHeader, PageLoading } from '../components/AdminPage.js';

const STATUS: Record<
  InvoiceStatus,
  { label: string; tone: 'success' | 'warning' | 'error' | 'neutral' }
> = {
  CERTIFIED: { label: 'Certificada', tone: 'success' },
  PENDING: { label: 'Pendiente', tone: 'warning' },
  FAILED: { label: 'Con error', tone: 'error' },
  VOIDED: { label: 'Anulada', tone: 'neutral' },
};

const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : e ? 'No se pudo completar la acción' : null;

export function InvoicesPage() {
  const regional = useRegional();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: regional.timeZone }).format(
    new Date(),
  );
  const [filter, setFilter] = useState({ from: today, to: today, status: '' });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Facturas"
        description="Facturas electrónicas FEL de las cuentas cobradas. Las pendientes se reintentan solas; las que tienen error se corrigen aquí."
      />
      <StatusCard />
      <Card variant="outlined" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <TextInput
            label="Desde"
            type="date"
            value={filter.from}
            onChange={(e) => setFilter({ ...filter, from: e.target.value })}
          />
          <TextInput
            label="Hasta"
            type="date"
            value={filter.to}
            onChange={(e) => setFilter({ ...filter, to: e.target.value })}
          />
          <Select
            label="Estado"
            value={filter.status}
            onChange={(e) => setFilter({ ...filter, status: e.target.value })}
            options={[
              { value: '', label: 'Todas' },
              ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })),
            ]}
          />
        </div>
        <InvoiceList filter={filter} />
      </Card>
      <Contingencies />
    </div>
  );
}

function StatusCard() {
  const status = useFelStatus();
  const action = useFelAction();
  const [message, setMessage] = useState<string | null>(null);
  if (status.isPending) return <PageLoading label="Cargando…" />;
  if (status.error || !status.data)
    return <PageError message="No se pudo leer el estado de la facturación." />;
  const s = status.data;
  const quota = s.quota;
  return (
    <Card variant="outlined" className="grid gap-4 sm:grid-cols-3">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-secondary">Emisor</span>
        <span className="text-base font-semibold">{s.issuerName || 'Sin configurar'}</span>
        <span className="text-sm">
          NIT {s.issuerNit || '—'} ·{' '}
          {s.afiliacion === 'PEQ' ? 'Pequeño contribuyente' : 'Contribuyente general'}
        </span>
        <span className="text-sm text-secondary">
          {s.configured
            ? s.environment === 'production'
              ? 'Certificador en producción'
              : 'Ambiente de pruebas (sin validez fiscal)'
            : 'La facturación no está configurada: escribe a DENGO'}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm text-secondary">Facturas del año</span>
        <span className="text-2xl font-bold tabular">
          {quota.used.toLocaleString('es-GT')}
          {quota.total !== null && ` de ${quota.total.toLocaleString('es-GT')}`}
        </span>
        {quota.periodStart && (
          <span className="text-sm text-secondary">
            Del {quota.periodStart} al {quota.periodEnd}
          </span>
        )}
      </div>
      <div className="flex flex-col items-start gap-2">
        <span className="text-sm">
          {s.pending} pendientes · {s.failed} con error
          {s.voidFailed > 0 && ` · ${s.voidFailed} anulaciones con error`}
        </span>
        <Button
          variant="outline"
          icon={<PlugZap />}
          loading={action.isPending}
          onClick={() =>
            action.mutate(
              { kind: 'test' },
              {
                onSuccess: (r) => setMessage('message' in r ? (r.message ?? null) : null),
                onError: (e) => setMessage(errorText(e)),
              },
            )
          }
        >
          Probar conexión
        </Button>
        {message && (
          <p role="status" className="text-sm font-semibold">
            {message}
          </p>
        )}
      </div>
    </Card>
  );
}

type Dialog =
  | { kind: 'void'; invoice: InvoiceRow }
  | { kind: 'reissue'; invoice: InvoiceRow }
  | { kind: 'credit'; invoice: InvoiceRow }
  | null;

function InvoiceList({ filter }: { filter: { from: string; to: string; status: string } }) {
  const list = useInvoices(filter);
  const regional = useRegional();
  const action = useFelAction();
  const [dialog, setDialog] = useState<Dialog>(null);
  if (list.isPending) return <PageLoading label="Cargando facturas…" />;
  if (list.error || !list.data) return <PageError message="No se pudo cargar la lista." />;
  if (list.data.length === 0)
    return <p className="text-base text-secondary">No hay facturas en esas fechas.</p>;
  return (
    <>
      <ul className="flex flex-col divide-y divide-accent">
        {list.data.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">
                  {inv.docType === 'NCRE' ? 'Nota de crédito' : inv.billName} · {inv.internalRef}
                </span>
                <Badge tone={STATUS[inv.status].tone}>{STATUS[inv.status].label}</Badge>
                {inv.accessNumber && <Badge tone="neutral">Contingencia {inv.accessNumber}</Badge>}
              </div>
              <span className="text-sm">
                {inv.receiverId} · {inv.receiverName} · {formatMoney(inv.total, regional)} ·{' '}
                {formatDateTime(inv.issuedAt, regional)}
              </span>
              {inv.serie && (
                <span className="text-sm text-secondary">
                  Serie {inv.serie} · No. {inv.number}
                </span>
              )}
              {(inv.error ?? inv.voidError) && inv.status !== 'CERTIFIED' && (
                <span className="text-sm font-semibold">{inv.error ?? inv.voidError}</span>
              )}
              {inv.voidError && inv.status === 'CERTIFIED' && (
                <span className="text-sm font-semibold">No se pudo anular: {inv.voidError}</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {inv.pdfUrl && (
                <a
                  href={inv.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md border border-secondary px-4 text-base font-semibold text-primary no-underline hover:bg-surface"
                >
                  <FileText aria-hidden className="size-5" />
                  PDF
                </a>
              )}
              {(inv.status === 'FAILED' || inv.status === 'PENDING') && (
                <Button
                  variant="outline"
                  icon={<RefreshCw />}
                  loading={action.isPending}
                  onClick={() => action.mutate({ kind: 'certify', id: inv.id })}
                >
                  Reintentar
                </Button>
              )}
              {inv.status !== 'VOIDED' && inv.docType !== 'NCRE' && (
                <Button
                  variant="outline"
                  onClick={() => setDialog({ kind: 'reissue', invoice: inv })}
                >
                  Refacturar
                </Button>
              )}
              {inv.canCredit && (
                <Button
                  variant="outline"
                  onClick={() => setDialog({ kind: 'credit', invoice: inv })}
                >
                  Nota de crédito
                </Button>
              )}
              {inv.status !== 'VOIDED' && (
                <Button variant="danger" onClick={() => setDialog({ kind: 'void', invoice: inv })}>
                  Anular
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {dialog?.kind === 'void' && (
        <VoidDialog invoice={dialog.invoice} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'reissue' && (
        <ReissueDialog invoice={dialog.invoice} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'credit' && (
        <CreditDialog invoice={dialog.invoice} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

function Outcome({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="rounded-md border-2 border-error bg-background px-4 py-3 text-base">
      {error}
    </p>
  ) : null;
}

function VoidDialog({ invoice, onClose }: { invoice: InvoiceRow; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const action = useFelAction();
  return (
    <Modal
      open
      onClose={onClose}
      title={`Anular ${invoice.internalRef}`}
      description="La SAT permite anular hasta el fin del mes siguiente al de emisión."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          action.mutate(
            { kind: 'void', id: invoice.id, reason: reason.trim() },
            { onSuccess: onClose },
          );
        }}
      >
        <TextInput
          label="Motivo"
          required
          minLength={3}
          maxLength={250}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Outcome error={errorText(action.error)} />
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={onClose}>
            Volver
          </Button>
          <Button
            type="submit"
            variant="danger"
            loading={action.isPending}
            disabled={reason.trim().length < 3}
          >
            Anular factura
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ReissueDialog({ invoice, onClose }: { invoice: InvoiceRow; onClose: () => void }) {
  const [receiverId, setReceiverId] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const action = useFelAction();
  const outcome = action.data && 'status' in action.data ? action.data : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={`Refacturar ${invoice.internalRef}`}
      description="Se anula esta factura y se emite otra igual para el nuevo NIT, CUI o CF."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          action.mutate(
            {
              kind: 'reissue',
              id: invoice.id,
              receiverId: receiverId.trim(),
              ...(receiverName.trim() ? { receiverName: receiverName.trim() } : {}),
            },
            { onSuccess: (r) => 'status' in r && r.status === 'CERTIFIED' && onClose() },
          );
        }}
      >
        <TextInput
          label="NIT, CUI o CF"
          required
          maxLength={20}
          value={receiverId}
          onChange={(e) => setReceiverId(e.target.value)}
        />
        <TextInput
          label="Nombre"
          maxLength={160}
          value={receiverName}
          onChange={(e) => setReceiverName(e.target.value)}
        />
        <Outcome error={errorText(action.error) ?? outcome?.error ?? null} />
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={onClose}>
            Volver
          </Button>
          <Button type="submit" loading={action.isPending} disabled={!receiverId.trim()}>
            Refacturar
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CreditDialog({ invoice, onClose }: { invoice: InvoiceRow; onClose: () => void }) {
  const regional = useRegional();
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'items' | 'amount'>(invoice.items.length ? 'items' : 'amount');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [amount, setAmount] = useState('');
  const action = useFelAction();
  const outcome = action.data && 'status' in action.data ? action.data : null;
  const items = invoice.items
    .map((i) => ({ orderItemId: i.orderItemId, quantity: qty[i.orderItemId] ?? 0 }))
    .filter((i) => i.quantity > 0);
  const ready =
    reason.trim().length >= 3 &&
    (mode === 'items' ? items.length > 0 : Number(toMoney(amount) ?? 0) > 0);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Nota de crédito de ${invoice.internalRef}`}
      description={`Queda ${formatMoney(invoice.creditable, regional)} por acreditar.`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          action.mutate(
            mode === 'items'
              ? { kind: 'credit', id: invoice.id, reason: reason.trim(), items }
              : {
                  kind: 'credit',
                  id: invoice.id,
                  reason: reason.trim(),
                  amount: toMoney(amount) ?? '0.00',
                },
            { onSuccess: (r) => 'status' in r && r.status === 'CERTIFIED' && onClose() },
          );
        }}
      >
        <TextInput
          label="Motivo"
          required
          minLength={3}
          maxLength={250}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Select
          label="Qué se acredita"
          value={mode}
          onChange={(e) => setMode(e.target.value as 'items' | 'amount')}
          options={[
            ...(invoice.items.length ? [{ value: 'items', label: 'Productos' }] : []),
            { value: 'amount', label: 'Un monto' },
          ]}
        />
        {mode === 'items' ? (
          <ul className="flex flex-col gap-3">
            {invoice.items.map((i) => (
              <li key={i.orderItemId} className="flex items-end justify-between gap-3">
                <span className="text-base">
                  {i.description} <span className="text-secondary">(facturado: {i.quantity})</span>
                </span>
                <NumberInput
                  label="Cantidad"
                  className="w-28"
                  value={qty[i.orderItemId] ?? 0}
                  min={0}
                  max={i.quantity}
                  onChange={(v) => setQty({ ...qty, [i.orderItemId]: v })}
                />
              </li>
            ))}
          </ul>
        ) : (
          <TextInput
            label="Monto"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
        <Outcome error={errorText(action.error) ?? outcome?.error ?? null} />
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={onClose}>
            Volver
          </Button>
          <Button type="submit" loading={action.isPending} disabled={!ready}>
            Emitir nota de crédito
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Periodos de contingencia para el aviso a la SAT (RF-289). */
function Contingencies() {
  const list = useContingencies();
  const regional = useRegional();
  const action = useFelAction();
  const [copied, setCopied] = useState<string | null>(null);
  if (!list.data || list.data.length === 0) return null;
  const copy = async (p: ContingencyPeriod) => {
    const text = [
      `NIT emisor: ${p.issuerNit}`,
      `Establecimiento: ${p.establishmentCode} (${p.branchName})`,
      `Inicio: ${formatDateTime(p.from, regional)}`,
      `Fin: ${formatDateTime(p.to, regional)}`,
      `Documentos emitidos en contingencia: ${p.count}`,
      `Motivo: ${p.reason}`,
    ].join('\n');
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(p.key);
  };
  return (
    <Card variant="outlined" className="flex flex-col gap-4">
      <h2 className="text-lg font-bold">Contingencias</h2>
      <p className="text-base text-secondary">
        Cada periodo sin certificador se avisa a la SAT en su Agencia Virtual. Copia los datos y
        márcalo como presentado.
      </p>
      <ul className="flex flex-col divide-y divide-accent">
        {list.data.map((p) => (
          <li key={p.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex flex-col gap-1">
              <span className="text-base font-semibold">
                {p.branchName} · {formatDateTime(p.from, regional)} a{' '}
                {formatDateTime(p.to, regional)}
              </span>
              <span className="text-sm">
                {p.count} documentos · {p.certified} certificados · {p.pending} pendientes
              </span>
              <Badge tone={p.notifiedAt ? 'success' : 'warning'}>
                {p.notifiedAt
                  ? `Presentado ${formatDateTime(p.notifiedAt, regional)}`
                  : 'Falta avisar a la SAT'}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void copy(p)}>
                {copied === p.key ? 'Copiado' : 'Copiar datos del aviso'}
              </Button>
              {!p.notifiedAt && (
                <Button
                  loading={action.isPending}
                  onClick={() => action.mutate({ kind: 'notified', invoiceIds: p.invoiceIds })}
                >
                  Marcar como presentado
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
