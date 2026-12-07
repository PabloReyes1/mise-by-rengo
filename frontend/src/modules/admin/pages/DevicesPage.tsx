// Configuración › Dispositivos: los equipos que se registraron al entrar (SC-74), con su nombre, y
// revocarlos (H3 #21, SC-65), y la prueba de impresión.
import type { AdminDevice, DeviceType } from '@mise/shared/contracts/auth';
import { Pencil, Printer } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { useRegional } from '../../../core/config/index.js';
import { formatDateTime } from '../../../core/format/index.js';
import { printWithDialog, testPage, type PaperWidth } from '../../../core/print/index.js';
import { useDevice } from '../../../core/session/index.js';
import { Badge, Button, Card, Modal, Select, TextInput } from '../../../core/ui/index.js';
import { useDevices, useRenameDevice, useRevokeDevice } from '../api/admin-api.js';
import { PageError, PageHeader, PageLoading } from '../components/AdminPage.js';

const TYPE_LABEL: Record<DeviceType, string> = {
  WAITER: 'Mesero',
  CASH: 'Caja',
  KDS: 'Cocina',
  ADMIN: 'Administración',
};

export function DevicesPage() {
  const device = useDevice();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dispositivos"
        description="Cada equipo queda registrado solo la primera vez que alguien entra en él con su usuario. Lo que ve cada quien depende de su rol (Configuración › Usuarios)."
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <DeviceList />
        <PrintTestCard deviceName={device?.name ?? 'Este dispositivo'} />
      </div>
    </div>
  );
}

/** Los dispositivos de la sucursal: renombrar y revocar (el revocado ya no entra ni sincroniza). */
function DeviceList() {
  const devices = useDevices();
  const regional = useRegional();
  const [editing, setEditing] = useState<AdminDevice | null>(null);

  return (
    <Card variant="outlined" className="flex flex-col gap-4">
      <h2 className="text-lg font-bold">Equipos registrados</h2>
      {devices.isPending ? (
        <PageLoading label="Cargando…" />
      ) : devices.error || !devices.data ? (
        <PageError message="No se pudo cargar la lista." />
      ) : (
        <ul className="flex flex-col divide-y divide-accent">
          {devices.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={d.revokedAt ? 'text-base text-secondary' : 'text-base font-semibold'}
                  >
                    {d.name}
                  </span>
                  <span className="text-sm text-secondary">{TYPE_LABEL[d.type]}</span>
                  {d.current && <Badge tone="neutral">Este</Badge>}
                  {d.revokedAt && <Badge tone="neutral">Revocado</Badge>}
                </div>
                <span className="text-sm text-secondary">
                  {d.revokedAt
                    ? `Revocado el ${formatDateTime(d.revokedAt, regional)}`
                    : d.lastSeenAt
                      ? `Visto por última vez: ${formatDateTime(d.lastSeenAt, regional)}`
                      : `Emparejado el ${formatDateTime(d.createdAt, regional)}`}
                </span>
              </div>
              {!d.revokedAt && (
                <Button
                  variant="outline"
                  icon={<Pencil />}
                  aria-label={`Editar ${d.name}`}
                  onClick={() => setEditing(d)}
                >
                  Editar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <DeviceDialog key={editing.id} device={editing} onClose={() => setEditing(null)} />
      )}
    </Card>
  );
}

function DeviceDialog({ device, onClose }: { device: AdminDevice; onClose: () => void }) {
  const [name, setName] = useState(device.name);
  const [confirm, setConfirm] = useState(false);
  const rename = useRenameDevice();
  const revoke = useRevokeDevice();
  const failure = rename.error ?? revoke.error;
  const error =
    failure instanceof ApiError ? failure.message : failure ? 'No se pudo guardar' : null;

  return (
    <Modal open onClose={onClose} title={device.name} description={TYPE_LABEL[device.type]}>
      {confirm ? (
        <div className="flex flex-col gap-4">
          <p className="text-base">
            {device.name} se cierra y ya no podrá entrar ni sincronizar. Lo que tenga sin enviar se
            pierde. Si alguien vuelve a entrar en él, se registra como un equipo nuevo.
          </p>
          {error && (
            <p
              role="alert"
              className="rounded-md border-2 border-error bg-background px-4 py-3 text-base"
            >
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="outline" onClick={() => setConfirm(false)}>
              No, volver
            </Button>
            <Button
              variant="danger"
              loading={revoke.isPending}
              onClick={() => revoke.mutate(device.id, { onSuccess: onClose })}
            >
              Revocar {device.name}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim())
              rename.mutate({ id: device.id, name: name.trim() }, { onSuccess: onClose });
          }}
        >
          <TextInput
            label="Nombre"
            value={name}
            maxLength={60}
            required
            onChange={(e) => setName(e.target.value)}
          />
          {error && (
            <p
              role="alert"
              className="rounded-md border-2 border-error bg-background px-4 py-3 text-base"
            >
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="outline"
              disabled={device.current}
              title={device.current ? 'Revócalo desde otro dispositivo' : undefined}
              onClick={() => setConfirm(true)}
            >
              Revocar
            </Button>
            <div className="flex gap-3">
              <Button variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!name.trim()} loading={rename.isPending}>
                Guardar
              </Button>
            </div>
          </div>
          {device.current && (
            <p className="text-sm text-secondary">
              Es el dispositivo que estás usando: para revocarlo, hazlo desde otro.
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}

/** Imprime la página de prueba con el diálogo del sistema (ADR-003 actualizado, 2026-11-23). */
function PrintTestCard({ deviceName }: { deviceName: string }) {
  const regional = useRegional();
  const [width, setWidth] = useState<PaperWidth>(80);
  return (
    <Card variant="outlined" className="flex flex-col gap-4">
      <h2 className="text-lg font-bold">Probar impresión</h2>
      <p className="text-base">
        No hay que configurar impresoras: al imprimir se abre el diálogo del sistema y eliges la
        impresora que quieras (USB, red o AirPrint).
      </p>
      <Select
        label="Papel"
        value={String(width)}
        options={[
          { value: '80', label: '80 mm' },
          { value: '58', label: '58 mm' },
        ]}
        onChange={(e) => setWidth(e.target.value === '58' ? 58 : 80)}
      />
      <Button
        variant="secondary"
        icon={<Printer />}
        onClick={() =>
          void printWithDialog(
            testPage({
              deviceName,
              paperWidth: width,
              printedAt: formatDateTime(new Date().toISOString(), regional),
            }),
            width,
          )
        }
      >
        Imprimir página de prueba
      </Button>
    </Card>
  );
}
