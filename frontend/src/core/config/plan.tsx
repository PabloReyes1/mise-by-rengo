// Plan del cliente (RF-257, Docs/21 §4): qué módulos trae y la invitación a Mise Pro con candado.
// El precio no va aquí: solo se dice qué trae Pro y cómo pedirlo a DENGO.
import { moduleOn, type ModuleKey } from '@mise/shared/contracts/config';
import type { FelReceiptInfo } from '@mise/shared/contracts/fel';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api/index.js';
import { Check, Lock, MessageCircle } from 'lucide-react';
import { Card } from '../ui/index.js';
import { usePublicConfig } from './public.js';

/** ¿El plan incluye el módulo? Mientras carga la configuración se asume que sí (no parpadea). */
export function useModule(key: ModuleKey): boolean {
  const { data } = usePublicConfig();
  return data ? moduleOn(data.modules, key) : true;
}

interface Pitch {
  title: string;
  lead: string;
  points: string[];
  plan: string;
}

const PITCH: Record<ModuleKey, Pitch> = {
  advancedReports: {
    title: 'El dashboard y los reportes son parte de Mise Pro',
    lead: 'Sabe cuánto vendes, qué platillo te deja más y cómo trabaja tu equipo, sin sacar cuentas a mano.',
    points: [
      'Ventas del día al momento, comparadas con la semana pasada',
      'Ventas por producto, por mesero, por método de pago y por hora',
      'Tiempos de cocina y cortes de caja de cualquier fecha',
      'Exportación a Excel y CSV',
    ],
    plan: 'Mise Pro',
  },
  recipes: {
    title: 'Recetas y costeo son parte de Mise Pro',
    lead: 'Conoce cuánto te cuesta cada platillo y cuánto te deja, con el precio de tus insumos.',
    points: [
      'Costo de cada platillo con su receta',
      'Precio sugerido según el margen que buscas',
      'Avisos cuando sube un insumo y el platillo deja de ser rentable',
    ],
    plan: 'Mise Pro',
  },
  multiBranch: {
    title: 'Varias sucursales son parte de Mise Pro',
    lead: 'Maneja todos tus locales en un solo lugar y compáralos.',
    points: ['Menú y usuarios compartidos', 'Reportes de cada sucursal y de todas juntas'],
    plan: 'Mise Pro',
  },
  ai: {
    title: 'El asistente de IA es parte de Mise Pro',
    lead: 'Pregunta en tus palabras y recibe la respuesta con tus datos, en tablas y gráficas.',
    points: [
      '"¿Cuánto vendí este mes comparado con el anterior?"',
      '"¿Qué platillos se venden menos los fines de semana?"',
      'Se usa con paquetes de preguntas',
    ],
    plan: 'Mise Pro',
  },
  fel: {
    title: 'La facturación electrónica es parte de Mise Pro con facturación',
    lead: 'Emite la factura FEL al cobrar, sin salir de Mise y aunque se vaya el internet.',
    points: [
      'Factura certificada al momento de cobrar',
      'Facturas en contingencia cuando no hay internet',
      'Anulaciones y notas de crédito',
    ],
    plan: 'Mise Pro con facturación',
  },
};

/** Enlace de WhatsApp de DENGO con el mensaje listo; null si no está configurado. */
export function useDengoWhatsapp(message: string): string | null {
  const number = usePublicConfig().data?.platformWhatsapp;
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null;
}

/** Pantalla que reemplaza a un módulo que el plan no trae. */
export function PlanUpgrade({ module }: { module: ModuleKey }) {
  const pitch = PITCH[module];
  const tradeName = usePublicConfig().data?.tradeName ?? '';
  const whatsapp = useDengoWhatsapp(
    `Hola, soy de ${tradeName}. Quiero activar ${pitch.plan} en Mise.`.replace('de .', '.'),
  );
  return (
    <Card variant="outlined" className="mx-auto flex w-full max-w-2xl flex-col gap-5 p-6">
      <div className="flex items-center gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface">
          <Lock aria-hidden className="size-6 text-primary" />
        </span>
        <h1 className="text-xl font-semibold text-primary">{pitch.title}</h1>
      </div>
      <p className="text-base text-primary">{pitch.lead}</p>
      <ul className="flex flex-col gap-2">
        {pitch.points.map((p) => (
          <li key={p} className="flex items-start gap-2 text-base text-primary">
            <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-success" />
            {p}
          </li>
        ))}
      </ul>
      {whatsapp ? (
        <a
          href={whatsapp}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-12 items-center justify-center gap-2 self-start rounded-md bg-primary px-5 text-base font-semibold text-white no-underline hover:opacity-90"
        >
          <MessageCircle aria-hidden className="size-5" />
          Pedir {pitch.plan} a DENGO
        </a>
      ) : (
        <p className="text-base font-semibold text-secondary">Para activarlo, escríbele a DENGO.</p>
      )}
    </Card>
  );
}

const FEL_INFO_KEY = 'mise.fel.receiptInfo';

/**
 * Datos del emisor para imprimir la factura, también sin internet (Docs/22 §6): se guardan en el
 * equipo cada vez que llegan del servidor.
 */
export function useFelReceiptInfo() {
  const on = useModule('fel');
  return useQuery({
    queryKey: ['fel', 'receipt-info'],
    enabled: on,
    staleTime: 60 * 60_000,
    queryFn: async () => {
      try {
        const info = await apiFetch<FelReceiptInfo>('/fel/receipt-info');
        localStorage.setItem(FEL_INFO_KEY, JSON.stringify(info));
        return info;
      } catch (err) {
        const saved = localStorage.getItem(FEL_INFO_KEY);
        if (saved) return JSON.parse(saved) as FelReceiptInfo;
        throw err;
      }
    },
  });
}
