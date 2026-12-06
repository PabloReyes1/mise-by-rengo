// Muestra un QR de traspaso en pantalla grande (Docs/09 §6.5). Si tiene varias partes, las va
// pasando solas para que la cámara del otro dispositivo las junte.
import { useEffect, useState } from 'react';
import { qrSvg } from '../../print/index.js';
import { Button, Modal } from '../../ui/index.js';

const PART_MS = 700;

export interface QrShowDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Qué hacer con el QR: "Muéstralo a la pantalla de cocina" */
  description: string;
  /** Textos del QR; null mientras se arman */
  texts: string[] | null;
  error?: string | null;
}

export function QrShowDialog({
  open,
  onClose,
  title,
  description,
  texts,
  error,
}: QrShowDialogProps) {
  const [part, setPart] = useState(0);
  const total = texts?.length ?? 0;

  useEffect(() => {
    setPart(0);
    if (!open || total < 2) return;
    const id = setInterval(() => setPart((p) => (p + 1) % total), PART_MS);
    return () => clearInterval(id);
  }, [open, total]);

  // La pantalla no se apaga mientras se muestra el QR (si el navegador lo permite)
  useEffect(() => {
    if (!open || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    navigator.wakeLock
      .request('screen')
      .then((l) => (lock = l))
      .catch(() => undefined);
    return () => void lock?.release().catch(() => undefined);
  }, [open]);

  const text = texts?.[part];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      actions={
        <Button variant="secondary" onClick={onClose}>
          Listo
        </Button>
      }
    >
      {error && (
        <p role="alert" className="rounded-md border-2 border-error px-4 py-3 text-base">
          {error}
        </p>
      )}
      {!error && !text && <p className="text-base text-secondary">Armando el código…</p>}
      {text && (
        <div className="flex flex-col items-center gap-2">
          <div
            className="w-full max-w-[26rem] rounded-md bg-white p-2"
            // SVG generado aquí mismo (qrSvg), no viene de fuera
            dangerouslySetInnerHTML={{
              __html: qrSvg(
                text,
                total > 1 ? `Código QR, parte ${part + 1} de ${total}` : 'Código QR',
              ),
            }}
          />
          {total > 1 && (
            <p className="text-base font-semibold tabular" aria-live="off">
              Parte {part + 1} de {total}: deja la cámara quieta hasta que lea todas
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
