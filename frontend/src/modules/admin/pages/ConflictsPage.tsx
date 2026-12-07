// Administración › Conflictos (Docs/09 §6.4, permiso sync.resolve_conflicts). Lo que pasó sin
// conexión y no se pudo resolver solo: cobros por QR que no cuadran, ítems agregados después de la
// pre-cuenta, copias por QR cuyo original no llegó. El gerente revisa, hace lo que haga falta
// (cobrar, devolver, capturar) y deja escrito qué hizo. Toda resolución queda en la bitácora.
import type { Conflict } from '@mise/shared/contracts/sync';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { useRegional } from '../../../core/config/index.js';
import { formatDateTime } from '../../../core/format/index.js';
import { Badge, Button, Card, cx, Modal, TextArea } from '../../../core/ui/index.js';
import { useConflicts, useResolveConflict } from '../api/sync-api.js';
import { EmptyState, PageError, PageHeader, PageLoading } from '../components/AdminPage.js';

const TYPE_LABEL: Record<Conflict['type'], string> = {
  PAGO_DUPLICADO: 'Cobro repetido',
  DIFERENCIA_DE_PAGO: 'Cobro con otro monto',
  ITEM_EN_CUENTA_PAGADA: 'Ítems después de la pre-cuenta',
  QR_SIN_ORIGEN: 'Copia por QR sin original',
  CORTE_DIFERENTE: 'Corte distinto',
  MESA_DOBLE: 'Mesa abierta dos veces',
  CANCELACION_SOBRE_PAGADA: 'Cancelación en cuenta pagada',
  PRECIO_CAMBIADO: 'Precio cambiado',
  PASE_DOBLE: 'Mesa pasada y modificada',
};

/** Qué suele hacer el gerente en cada tipo (ayuda, no obliga). */
const HINT: Partial<Record<Conflict['type'], string>> = {
  PAGO_DUPLICADO:
    'Revisa con la caja si de verdad se cobró dos veces. Si sí, devuelve el dinero; si fue propina o sobrante, anótalo.',
  DIFERENCIA_DE_PAGO:
    'Revisa qué cambió en la cuenta después de la pre-cuenta (cancelaciones, descuentos) y si falta cobrar o devolver.',
  ITEM_EN_CUENTA_PAGADA:
    'La cuenta "Pendiente — conflicto" sigue abierta en la mesa: cóbrala o cancela esos ítems.',
  MESA_DOBLE:
    'En la pantalla de la mesa, une las dos (Unir otra mesa) o traslada la segunda a una mesa libre; sus pedidos no se perdieron.',
  CORTE_DIFERENTE:
    'Mientras la caja estaba sin conexión llegaron cobros o movimientos que el dispositivo no conocía. Revisa el reporte del corte y la diferencia con el cajero.',
  QR_SIN_ORIGEN:
    'El celular que hizo el pedido no lo subió. Revisa ese celular o captura el pedido con los datos de la copia.',
};

export function ConflictsPage() {
  const [status, setStatus] = useState<'ABIERTO' | 'RESUELTO'>('ABIERTO');
  const conflicts = useConflicts(status);
  const regional = useRegional();
  const [resolving, setResolving] = useState<Conflict | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Conflictos"
        description="Lo que pasó sin conexión y el sistema no pudo resolver solo. Revisa cada uno, haz lo que haga falta y deja escrito qué hiciste."
      />

      <div role="tablist" aria-label="Estado" className="flex gap-2">
        {(['ABIERTO', 'RESUELTO'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={status === s}
            onClick={() => setStatus(s)}
            className={cx(
              'min-h-11 rounded-md px-4 text-base font-semibold',
              status === s ? 'bg-primary text-white' : 'bg-surface text-primary',
            )}
          >
            {s === 'ABIERTO' ? 'Por revisar' : 'Resueltos'}
          </button>
        ))}
      </div>

      {conflicts.isPending && <PageLoading label="Cargando…" />}
      {conflicts.isError && <PageError message="No se pudieron cargar los conflictos." />}
      {conflicts.data?.length === 0 && (
        <EmptyState
          icon={CircleCheck}
          title={
            status === 'ABIERTO' ? 'No hay nada por revisar' : 'Todavía no hay conflictos resueltos'
          }
          description={
            status === 'ABIERTO'
              ? 'Cuando algo hecho sin conexión no se pueda resolver solo, aparecerá aquí.'
              : undefined
          }
        />
      )}

      <ul className="flex flex-col gap-3">
        {conflicts.data?.map((c) => (
          <li key={c.id}>
            <Card variant="outlined" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone={c.status === 'ABIERTO' ? 'warning' : 'success'}>
                  {TYPE_LABEL[c.type]}
                </Badge>
                <span className="text-sm text-secondary tabular">
                  {formatDateTime(c.createdAt, regional)}
                  {c.deviceName && ` · ${c.deviceName}`}
                </span>
              </div>
              <p className="text-base">{c.summary}</p>
              {c.status === 'ABIERTO' && HINT[c.type] && (
                <p className="text-sm text-secondary">{HINT[c.type]}</p>
              )}
              {c.status === 'RESUELTO' && (
                <p className="text-sm">
                  <span className="font-semibold">
                    {c.resolution === 'ACEPTADO' ? 'Revisado' : 'Descartado'}
                  </span>
                  {c.resolvedByName && ` por ${c.resolvedByName}`}
                  {c.resolvedAt && `, ${formatDateTime(c.resolvedAt, regional)}`}: {c.note}
                </p>
              )}
              {c.status === 'ABIERTO' && (
                <Button variant="outline" className="self-start" onClick={() => setResolving(c)}>
                  Resolver
                </Button>
              )}
            </Card>
          </li>
        ))}
      </ul>

      <ResolveDialog conflict={resolving} onClose={() => setResolving(null)} />
    </div>
  );
}

function ResolveDialog({ conflict, onClose }: { conflict: Conflict | null; onClose: () => void }) {
  const resolve = useResolveConflict();
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const close = () => {
    setNote('');
    setMissing(false);
    resolve.reset();
    onClose();
  };
  const submit = (resolution: 'ACEPTADO' | 'DESCARTADO') => {
    if (!conflict) return;
    if (!note.trim()) {
      setMissing(true);
      return;
    }
    resolve.mutate({ id: conflict.id, resolution, note: note.trim() }, { onSuccess: close });
  };
  const error =
    resolve.error instanceof ApiError
      ? resolve.error.message
      : resolve.error
        ? 'No se pudo guardar'
        : null;

  return (
    <Modal
      open={conflict !== null}
      onClose={close}
      title="Resolver conflicto"
      description={conflict?.summary}
      actions={
        <>
          <Button
            variant="secondary"
            disabled={resolve.isPending}
            onClick={() => submit('DESCARTADO')}
          >
            Descartar
          </Button>
          <Button loading={resolve.isPending} onClick={() => submit('ACEPTADO')}>
            Marcar revisado
          </Button>
        </>
      }
    >
      <TextArea
        label="¿Qué se hizo?"
        hint="Queda en la bitácora. Ej.: se devolvieron Q24 al cliente."
        value={note}
        maxLength={300}
        error={missing ? 'Escribe qué se hizo' : undefined}
        onChange={(e) => {
          setNote(e.target.value);
          setMissing(false);
        }}
      />
      {error && (
        <p role="alert" className="text-base text-error">
          {error}
        </p>
      )}
    </Modal>
  );
}
