// Marco común de las áreas: barra superior (restaurante, área, conexión, usuario) y el contenido.
// Sin sesión manda a entrar. Guía de UX del POS: Docs/18 §6c (barra superior).
import { LogOut, UserRoundCog, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Navigate, Outlet, useNavigate } from 'react-router';
import { usePublicConfig } from '../core/config/index.js';
import { useConnectivity, useOutbox, useRefetchWhenSynced } from '../core/offline/index.js';
import { useRealtimeConnection } from '../core/realtime/index.js';
import { sessionStore, useDevice, useSession } from '../core/session/index.js';
import { Button, ConnectionIndicator, Modal } from '../core/ui/index.js';
import type { DeviceArea } from './device-areas.js';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export function AppShell({ area }: { area: DeviceArea }) {
  const status = useConnectivity();
  const device = useDevice();
  const session = useSession();
  const config = usePublicConfig();
  const navigate = useNavigate();
  // Acciones guardadas en el dispositivo que faltan por enviar (core/offline, Pablito)
  const outbox = useOutbox();
  const [confirming, setConfirming] = useState(false);
  // Tiempo real (Socket.IO): una conexión mientras haya sesión
  useRealtimeConnection();
  // Al terminar de enviar lo guardado sin conexión, la pantalla se pone al día (SC-103)
  useRefetchWhenSynced();

  if (!device || !session) return <Navigate to="/entrar" replace />;

  // En equipos compartidos se cambia de persona; el celular del mesero es personal (Docs/18 §6c)
  const shared = device.type !== 'WAITER';
  const mine = outbox.pending.filter((o) => o.userId === session.user.id).length;
  const leave = () => {
    setConfirming(false);
    void sessionStore.logout().then(() => navigate('/entrar', { replace: true }));
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only rounded-md bg-primary px-4 py-3 font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-20"
      >
        Saltar al contenido
      </a>
      <header className="sticky top-0 z-10 flex min-h-14 items-center gap-3 border-b border-accent bg-background px-4 pt-[env(safe-area-inset-top)]">
        <div className="flex min-w-0 flex-1 items-baseline gap-3">
          <p className="hidden truncate text-sm font-semibold text-secondary sm:block">
            {config.data?.tradeName ?? 'Mise'}
          </p>
          <h1 className="truncate text-lg font-bold">{area.title}</h1>
        </div>
        <ConnectionIndicator status={status} pending={outbox.pending.length} />
        <span className="hidden text-sm font-semibold md:block">{session.user.fullName}</span>
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-bold text-primary md:hidden"
          title={session.user.fullName}
          aria-label={`Sesión de ${session.user.fullName}`}
          role="img"
        >
          {initials(session.user.fullName)}
        </span>
        <button
          type="button"
          onClick={() => (mine > 0 ? setConfirming(true) : leave())}
          className="flex min-h-12 items-center gap-2 rounded-md px-3 text-sm font-semibold text-secondary hover:bg-surface"
        >
          {shared ? (
            <UserRoundCog aria-hidden className="size-5" />
          ) : (
            <LogOut aria-hidden className="size-5" />
          )}
          <span className={shared ? 'hidden sm:inline' : undefined}>
            {shared ? 'Cambiar usuario' : 'Salir'}
          </span>
          {shared && <span className="sr-only sm:hidden">Cambiar usuario</span>}
        </button>
      </header>
      {outbox.pending.length > 0 ? (
        // Bien visible, también en celular (arreglo 2 de la demo de H2, doc 17 §5)
        <p
          role="status"
          className="sticky top-14 z-10 flex min-h-11 items-center justify-center gap-2 bg-warning px-4 text-center text-base font-semibold text-primary"
        >
          {outbox.pending.length === 1
            ? '1 acción sin enviar'
            : `${outbox.pending.length} acciones sin enviar`}
          {status === 'offline' ? ': se enviarán solas al volver la conexión' : ': enviando…'}
        </p>
      ) : (
        status === 'offline' && (
          // Qué se puede y qué no sin internet, en una línea (como Toast; Docs/09 §8)
          <p
            role="status"
            className="sticky top-14 z-10 flex min-h-11 items-center justify-center gap-2 bg-surface px-4 text-center text-sm font-semibold text-primary"
          >
            <WifiOff aria-hidden className="size-4 shrink-0" />
            Sin internet: puedes tomar pedidos y cobrar; abrir turno, reportes y configuración
            esperan a que vuelva.
          </p>
        )
      )}
      <main
        id="contenido"
        className="flex flex-1 flex-col px-4 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <Outlet />
      </main>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={shared ? '¿Cambiar de usuario?' : '¿Salir?'}
        actions={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Quedarme
            </Button>
            <Button onClick={leave}>{shared ? 'Cambiar usuario' : 'Salir'}</Button>
          </>
        }
      >
        <p className="text-base">
          {mine === 1 ? 'Tienes 1 acción sin enviar.' : `Tienes ${mine} acciones sin enviar.`} No se
          pierden: este equipo las enviará a tu nombre cuando vuelva la conexión.
        </p>
      </Modal>
    </div>
  );
}
