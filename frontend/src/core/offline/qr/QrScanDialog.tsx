// Lee un QR de traspaso con la cámara o con un lector 2D (que escribe como teclado), junta sus
// partes, verifica la firma y entrega la copia (Docs/09 §6.5). Todo funciona sin internet: el
// decodificador va dentro de la app.
import type { QrKind, QrPayload } from '@mise/shared/contracts/sync';
import { useEffect, useRef, useState } from 'react';
import { sessionStore } from '../../session/index.js';
import { Button, Modal } from '../../ui/index.js';
import { createQrAssembler, QrError, qrWarnings, readQr } from './index.js';

export interface QrScanDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  kind: QrKind;
  /** Recibe la copia ya verificada; si lanza un error, se muestra y se puede volver a leer */
  onPayload: (payload: QrPayload) => Promise<void> | void;
}

type Detect = (video: HTMLVideoElement) => Promise<string | null>;

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

/** BarcodeDetector donde exista (Chrome en Android); si no, jsQR (va con la app). */
async function makeDetector(canvas: HTMLCanvasElement): Promise<Detect> {
  const Native = (
    window as unknown as { BarcodeDetector?: new (o: unknown) => BarcodeDetectorLike }
  ).BarcodeDetector;
  if (Native) {
    try {
      const detector = new Native({ formats: ['qr_code'] });
      return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
    } catch {
      // sigue con jsQR
    }
  }
  const { default: jsQR } = await import('jsqr');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return (video) => {
    if (!ctx || !video.videoWidth) return Promise.resolve(null);
    // Se reduce a 640 px de ancho: suficiente para leer y mucho más rápido
    const scale = Math.min(1, 640 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return Promise.resolve(
      jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null,
    );
  };
}

export function QrScanDialog({ open, onClose, title, kind, onPayload }: QrScanDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const assembler = useRef(createQrAssembler());
  const busy = useRef(false);
  const [camera, setCamera] = useState<'starting' | 'on' | 'unavailable'>('starting');
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ payload: QrPayload; warnings: string[] } | null>(null);
  const [typed, setTyped] = useState('');

  const deliver = async (payload: QrPayload) => {
    try {
      await onPayload(payload);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la copia');
    }
  };

  /** Procesa una lectura (de la cámara o del lector). */
  const handle = async (text: string) => {
    if (busy.current || pending) return;
    busy.current = true;
    try {
      const state = assembler.current.add(text);
      if (state.status === 'partial') {
        setProgress(`Leídas ${state.have} de ${state.total} partes…`);
        return;
      }
      if (state.kind !== kind) {
        throw new QrError(
          'CONTENT',
          kind === 'K' ? 'Este QR no es de una comanda.' : 'Este QR no es de una pre-cuenta.',
        );
      }
      setProgress(null);
      const payload = await readQr(kind, state.data);
      const warnings = qrWarnings(payload, {
        branchId: sessionStore.getDevice()?.branchId ?? payload.branchId,
        now: Date.now(),
      });
      setError(null);
      if (warnings.length > 0) setPending({ payload, warnings });
      else await deliver(payload);
    } catch (e) {
      setError(e instanceof QrError ? e.message : 'No se pudo leer el código.');
    } finally {
      busy.current = false;
    }
  };
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });

  useEffect(() => {
    if (!open) return;
    assembler.current = createQrAssembler();
    setError(null);
    setProgress(null);
    setPending(null);
    setTyped('');
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = '';

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera('unavailable');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
      } catch {
        setCamera('unavailable');
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setCamera('on');
      const detect = await makeDetector(canvasRef.current!);
      const loop = async () => {
        if (stopped) return;
        const text = await detect(video).catch(() => null);
        // La misma parte se ve muchas veces seguidas: solo se procesa al cambiar
        if (text && text !== last) {
          last = text;
          await handleRef.current(text);
        }
        timer = setTimeout(() => void loop(), 150);
      };
      void loop();
    };
    setCamera('starting');
    void start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description="Apunta la cámara al código del otro dispositivo o del papel."
      actions={
        pending ? (
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void deliver(pending.payload)}>Aceptar de todos modos</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Cerrar
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative overflow-hidden rounded-md bg-primary">
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label="Vista de la cámara"
            className={camera === 'on' ? 'aspect-square w-full object-cover' : 'hidden'}
          />
          {camera === 'starting' && (
            <p className="px-4 py-10 text-center text-base text-white">Abriendo la cámara…</p>
          )}
          {camera === 'unavailable' && (
            <p className="px-4 py-6 text-center text-base text-white">
              No se pudo usar la cámara. Revisa el permiso del navegador o usa un lector de QR.
            </p>
          )}
        </div>
        <canvas ref={canvasRef} className="hidden" />
        {progress && (
          <p role="status" className="text-base font-semibold">
            {progress}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md border-2 border-error px-4 py-3 text-base">
            {error}
          </p>
        )}
        {pending && (
          <div role="alert" className="rounded-md border-2 border-warning px-4 py-3 text-base">
            {pending.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
        )}
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const text = typed.trim();
            setTyped('');
            if (text) void handle(text);
          }}
        >
          <label htmlFor="qr-lector" className="text-sm font-semibold">
            Con lector de QR: toca aquí y lee el código
          </label>
          <input
            id="qr-lector"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="min-h-12 rounded-md border-2 border-accent bg-background px-3 text-base"
          />
        </form>
      </div>
    </Modal>
  );
}
