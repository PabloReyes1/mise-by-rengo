// KDS (Docs/05 pasos 5 a 7, RF-050 a RF-058, Docs/18 §6c): los pedidos nuevos y en preparación en
// una rejilla que usa todo el ancho, del más antiguo al más nuevo (como Toast o Square KDS); a la
// derecha "Todo el día" y los listos con "Regresar". Cada tarjeta dice si es nuevo o en
// preparación. Se actualiza por tiempo real y suena con cada pedido nuevo. Dueño: Deniscito.
// Sin conexión (Docs/09 §9): aviso rojo grande, las acciones se guardan en el dispositivo y los
// pedidos nuevos entran escaneando el QR del mesero ("POR QR", Docs/09 §6.5).
import { qrComandaSchema } from '@mise/shared/contracts/sync';
import { useQueryClient } from '@tanstack/react-query';
import { ChefHat, QrCode, Undo2, Volume2, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { OutboxRejectedError, QrScanDialog, useConnectivity } from '../../../core/offline/index.js';
import { REALTIME_EVENTS, useRealtimeEvents } from '../../../core/realtime/index.js';
import { Button, useNow } from '../../../core/ui/index.js';
import { KDS_KEY, useKdsAction, useKdsOrders, useQrCopies } from '../api/kds-api.js';
import { KdsCard, kdsFolio, kdsWhere } from '../components/KdsCard.js';
import { AllDayPanel, ReadyPanel } from '../components/KdsSidebar.js';
import { allDayCounts } from '../hooks/kds-all-day.js';
import { mergeQueue, type KdsAction, type KdsView } from '../hooks/kds-offline.js';
import { useKdsTiming } from '../hooks/kds-timing.js';
import { useKdsSound } from '../hooks/useKdsSound.js';

function errorText(error: unknown): string {
  if (error instanceof ApiError || error instanceof OutboxRejectedError) return error.message;
  return 'No se pudo completar la acción';
}

export function KdsPage() {
  const qc = useQueryClient();
  const orders = useKdsOrders();
  const now = useNow(15_000);
  const connection = useConnectivity();
  const action = useKdsAction();
  const copies = useQrCopies(orders.data);
  const list = mergeQueue(orders.data ?? [], copies.views);
  const timing = useKdsTiming();
  const sound = useKdsSound(list, timing);
  const [scanning, setScanning] = useState(false);

  useRealtimeEvents((e) => {
    if (e.event === REALTIME_EVENTS.resyncRequired || e.event.startsWith('order.')) {
      void qc.invalidateQueries({ queryKey: KDS_KEY });
    }
    // Pedido nuevo: suena una vez. Uno que llegó tarde (ya salió impreso) no suena (Docs/09 §9)
    const late = (e.data as { syncedLate?: boolean } | null)?.syncedLate === true;
    if (e.event === REALTIME_EVENTS.orderSent && !late) sound.play('new');
  });

  // Al quedarse sin conexión suena una vez la alerta (Docs/09 §9)
  const previous = useRef(connection);
  const { play } = sound;
  useEffect(() => {
    if (connection === 'offline' && previous.current !== 'offline') play('late');
    previous.current = connection;
  }, [connection, play]);

  const run = (order: KdsView, a: KdsAction) => {
    if (order.viaQr) void copies.act(a);
    else action.mutate(a);
  };
  const active = list.filter((o) => o.status === 'ENVIADO' || o.status === 'EN_PREPARACION');
  const fresh = active.filter((o) => o.status === 'ENVIADO').length;
  // Listos: el más reciente primero; "Recuperar último" regresa ese
  const ready = list
    .filter((o) => o.status === 'LISTO')
    .sort((a, b) => Date.parse(b.readyAt ?? b.sentAt) - Date.parse(a.readyAt ?? a.sentAt));
  const lastReady = ready[0] ?? null;
  const allDay = allDayCounts(list);
  const recall = (o: KdsView) => run(o, { kind: 'recall', orderId: o.id });
  const busyId = action.isPending ? (action.variables?.orderId ?? null) : null;
  const scanButton = (variant: 'secondary' | 'outline') => (
    <Button
      variant={variant}
      size={variant === 'secondary' ? 'lg' : undefined}
      icon={<QrCode />}
      onClick={() => setScanning(true)}
    >
      Escanear comanda
    </Button>
  );

  return (
    <div className="flex w-full flex-col gap-4">
      {connection === 'offline' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-md bg-error px-4 py-4 text-white"
        >
          <WifiOff aria-hidden className="size-8 shrink-0" />
          <p className="min-w-0 flex-1 text-xl font-bold">
            SIN CONEXIÓN: usar las comandas impresas o escanear el QR del mesero
          </p>
          {scanButton('secondary')}
        </div>
      )}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="text-xl font-bold">Cocina</h2>
          <p className="text-base font-semibold" aria-live="polite">
            <span className="tabular">{fresh}</span> nuevos ·{' '}
            <span className="tabular">{active.length - fresh}</span> en preparación ·{' '}
            <span className="tabular">{ready.length}</span> listos
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {connection === 'unstable' && (
            <span
              role="status"
              className="rounded-md bg-warning px-3 py-2 text-base font-bold text-primary"
            >
              Sin tiempo real: se actualiza cada 10 s
            </span>
          )}
          {!sound.enabled && (
            <Button variant="secondary" icon={<Volume2 />} onClick={sound.enable}>
              Activar sonido
            </Button>
          )}
          <Button
            variant="outline"
            icon={<Undo2 />}
            disabled={!lastReady}
            loading={!!lastReady && busyId === lastReady.id}
            aria-label={
              lastReady
                ? `Recuperar el último listo: ${kdsWhere(lastReady).title}, orden ${kdsFolio(lastReady)}`
                : 'Recuperar el último listo (no hay listos)'
            }
            onClick={() => lastReady && recall(lastReady)}
          >
            Recuperar último
          </Button>
          {connection !== 'offline' && scanButton('outline')}
        </div>
      </header>

      {action.error && (
        <p
          role="alert"
          className="rounded-md border-2 border-error bg-background px-4 py-3 text-base"
        >
          {errorText(action.error)}
        </p>
      )}
      {orders.isPending && copies.views.length === 0 && (
        <p className="text-base text-secondary">Cargando pedidos…</p>
      )}
      {orders.isError && !orders.data && connection !== 'offline' && (
        <p role="alert" className="text-base">
          No se pudo cargar la cola de cocina.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-label="Pedidos por preparar" className="min-w-0">
          {active.length === 0 && !orders.isPending ? (
            <div className="flex flex-col items-center gap-2 rounded-md bg-surface px-4 py-12 text-center">
              <ChefHat aria-hidden className="size-10" />
              <p className="text-xl font-bold">Sin pedidos por preparar</p>
              <p className="text-base">Los pedidos nuevos aparecen aquí y suenan al llegar.</p>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] items-start gap-3">
              {active.map((o) => (
                <KdsCard
                  key={o.id}
                  order={o}
                  now={now}
                  timing={timing}
                  busy={busyId === o.id}
                  onAccept={() => run(o, { kind: 'accept', orderId: o.id })}
                  onReady={() => run(o, { kind: 'ready', orderId: o.id })}
                  onItemReady={(itemId) => run(o, { kind: 'itemReady', orderId: o.id, itemId })}
                />
              ))}
            </div>
          )}
        </section>
        <aside
          aria-label="Resumen de cocina"
          className="flex flex-col gap-4 lg:sticky lg:top-18 lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto"
        >
          <AllDayPanel lines={allDay} />
          <ReadyPanel orders={ready} now={now} busyId={busyId} onRecall={recall} />
        </aside>
      </div>

      <QrScanDialog
        open={scanning}
        onClose={() => setScanning(false)}
        title="Escanear comanda"
        kind="K"
        onPayload={async (payload) => {
          const comanda = qrComandaSchema.parse(payload);
          if (orders.data?.some((o) => o.id === comanda.order.id)) {
            throw new Error('Este pedido ya está en la pantalla.');
          }
          await copies.add(comanda);
          play('new');
        }}
      />
    </div>
  );
}
