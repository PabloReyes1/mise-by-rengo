// Mesas del mesero (Docs/05 paso 2, RF-020, RF-109): zonas, mesas con su estado, abrir mesa y
// para llevar. Mobile first a 360 px (RNF-060).
import type { FloorTable } from '@mise/shared/contracts/floor';
import { formatMoney } from '../../../core/format/index.js';
import { BellRing, CircleAlert, Info, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useRegional } from '../../../core/config/index.js';
import { formatTime } from '../../../core/format/index.js';
import { outbox, useOutbox } from '../../../core/offline/index.js';
import { useSession } from '../../../core/session/index.js';
import { Button, Card, cx, elapsedLabel, elapsedMinutes, useNow } from '../../../core/ui/index.js';
import { useFloor, useOpenOccupancies } from '../api/floor-api.js';
import { useCancelReasons, useMenu } from '../api/order-api.js';
import { QUEUED_MESSAGE } from '../components/errors.js';
import { OpenTableDialog } from '../components/OpenTableDialog.js';
import { TableCard } from '../components/TableCard.js';
import { TakeawayDialog } from '../components/TakeawayDialog.js';
import { ChipButton, ScrollRow } from '../components/ScrollRow.js';
import { defaultFloorScope, inScope, type FloorScope } from '../components/pos-helpers.js';

export function FloorPage() {
  const floor = useFloor();
  // El menú se descarga con conexión para poder tomar pedidos después sin internet (Docs/09 §8)
  useMenu();
  useCancelReasons();
  const open = useOpenOccupancies();
  const session = useSession();
  const regional = useRegional();
  const navigate = useNavigate();
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [opening, setOpening] = useState<FloorTable | null>(null);
  const [takeaway, setTakeaway] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useOutbox();
  const now = useNow();
  const [scopeChoice, setScope] = useState<FloorScope | null>(null);

  const myId = session?.user.id;
  const zones = floor.data?.zones ?? [];
  const allTables = zones.flatMap((z) => z.tables);
  // "Todas" si es el único mesero con mesas; "Mis mesas" si hay otros (Docs/18 §6c)
  const scope = scopeChoice ?? defaultFloorScope(allTables, myId);
  const mineCount = allTables.filter(
    (t) => t.status === 'OCUPADA' && t.occupancy?.waiterId === myId,
  ).length;
  const busyCount = allTables.filter((t) => t.status === 'OCUPADA').length;
  const zone = zones.find((z) => z.id === zoneId) ?? zones[0];
  const shown = (zone?.tables ?? []).filter((t) => inScope(t, scope, myId));
  const withoutTable = (open.data ?? []).filter((o) => o.tableId === null);
  const takeaways = withoutTable.filter((o) => o.orderTypeCode !== 'MESA');
  // Mesas abiertas dos veces sin conexión (MESA_DOBLE): quedaron sin mesa hasta unirlas o trasladarlas
  const unassigned = withoutTable.filter((o) => o.orderTypeCode === 'MESA');
  const ago = (iso: string) => {
    const m = elapsedMinutes(iso, now);
    return m < 1 ? 'recién' : `hace ${elapsedLabel(m)}`;
  };
  const goTo = (occupancyId: string) => navigate(`/mesero/ocupacion/${occupancyId}`);
  const queued = () => {
    setOpening(null);
    setTakeaway(false);
    setNotice(QUEUED_MESSAGE);
  };

  const select = (table: FloorTable) => {
    setNotice(null);
    if (table.status === 'LIBRE') setOpening(table);
    else if (table.occupancy) void goTo(table.occupancy.id);
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col">
            <h2 className="text-xl font-bold">Mesas</h2>
            {floor.data && (
              <p className="text-sm text-secondary tabular">
                {busyCount} ocupadas de {allTables.length}
              </p>
            )}
          </div>
          <Button variant="outline" icon={<ShoppingBag />} onClick={() => setTakeaway(true)}>
            Para llevar
          </Button>
        </div>
        {allTables.length > 0 && (
          <div
            role="radiogroup"
            aria-label="Qué mesas ver"
            className="grid grid-cols-2 gap-1 rounded-md border border-secondary bg-background p-1"
          >
            {(
              [
                ['mine', `Mis mesas · ${mineCount}`],
                ['all', `Todas · ${busyCount}`],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={scope === value}
                onClick={() => setScope(value)}
                className={cx(
                  'min-h-12 rounded-sm px-3 text-base font-semibold tabular',
                  scope === value ? 'bg-primary text-white' : 'text-secondary hover:bg-surface',
                )}
              >
                {text}
              </button>
            ))}
          </div>
        )}
      </header>

      {notice && queue.pending.length > 0 && (
        <p role="status" className="flex items-start gap-2 rounded-md bg-surface p-3 text-base">
          <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-secondary" />
          <span>{notice}</span>
        </p>
      )}

      {/* Acciones que se guardaron sin conexión y el servidor rechazó al enviarlas (Docs/09 §4) */}
      {queue.rejected.map((op) => (
        <div
          key={op.seq}
          role="alert"
          className="flex flex-wrap items-start gap-3 rounded-md border-2 border-error bg-background p-3"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
          <p className="min-w-0 flex-1 text-base">
            <span className="font-bold">No se pudo: {op.label}.</span>{' '}
            {op.lastError?.message ?? 'El servidor rechazó la acción.'}
          </p>
          <Button variant="outline" onClick={() => void outbox.dismiss(op.seq)}>
            Entendido
          </Button>
        </div>
      ))}

      {floor.isPending && <p className="text-base text-secondary">Cargando mesas…</p>}
      {floor.isError && (
        <p role="alert" className="text-base">
          No se pudieron cargar las mesas. Revisa la conexión.
        </p>
      )}
      {floor.data && zones.length === 0 && (
        <Card className="flex flex-col gap-1">
          <p className="text-base font-semibold">Todavía no hay mesas.</p>
          <p className="text-base">El administrador las crea en Administración › Mesas.</p>
        </Card>
      )}

      {zones.length > 1 && (
        <ScrollRow label="Zonas">
          <ul className="flex gap-2">
            {zones.map((z) => {
              const visible = z.tables.filter((t) => inScope(t, scope, myId));
              const busy = visible.filter((t) => t.status === 'OCUPADA').length;
              const ready = visible.some((t) => t.service === 'LISTA');
              return (
                <li key={z.id}>
                  <ChipButton active={z.id === zone?.id} onClick={() => setZoneId(z.id)}>
                    {z.name}
                    <span className="text-sm font-normal tabular">
                      {busy}/{visible.length}
                    </span>
                    {ready && (
                      <span className="flex items-center gap-1 rounded-full bg-success px-2 py-0.5 text-xs font-bold text-white">
                        <BellRing aria-hidden className="size-3.5" />
                        Lista
                      </span>
                    )}
                  </ChipButton>
                </li>
              );
            })}
          </ul>
        </ScrollRow>
      )}

      {zone && (
        <section aria-label={`Mesas de ${zone.name}`}>
          {shown.length === 0 ? (
            <p className="text-base text-secondary">
              No tienes mesas en {zone.name}. Toca «Todas» para ver las de los demás.
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {shown.map((t) => (
                <li key={t.id}>
                  <TableCard
                    table={t}
                    isMine={t.occupancy?.waiterId === myId}
                    onSelect={select}
                    now={now}
                    pending={
                      t.occupancy && t.occupancy.pendingTotal !== '0.00'
                        ? formatMoney(t.occupancy.pendingTotal, regional)
                        : null
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {[
        { title: 'Mesas sin asignar', list: unassigned },
        { title: 'Para llevar', list: takeaways },
      ].map(({ title, list }) =>
        list.length === 0 ? null : (
          <section key={title} className="flex flex-col gap-3">
            <h3 className="text-lg font-bold">{title}</h3>
            <ul className="flex flex-col gap-2">
              {list.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => void goTo(o.id)}
                    className="flex min-h-14 w-full items-center justify-between gap-3 rounded-md border border-accent bg-background px-4 text-left hover:bg-surface"
                  >
                    <span className="font-semibold">{o.customerName ?? 'Sin nombre'}</span>
                    <span className="text-sm text-secondary tabular">
                      {formatTime(o.openedAt, regional)} · {ago(o.openedAt)} · {o.waiterName}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ),
      )}

      <OpenTableDialog
        table={opening}
        onClose={() => setOpening(null)}
        onOpened={(occ) => void goTo(occ.id)}
        onQueued={queued}
      />
      <TakeawayDialog
        open={takeaway}
        onClose={() => setTakeaway(false)}
        onOpened={(occ) => void goTo(occ.id)}
        onQueued={queued}
      />
    </div>
  );
}
