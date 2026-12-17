// Tarjeta "Asistente de IA" de Administración › Restaurante (Docs/10 §8, RF-259): preguntas
// compradas, usadas y restantes, y lo que van costando. El saldo no se reinicia cada mes.
import { AI_LOW_BALANCE } from '@mise/shared/contracts/ai';
import { MessageCircle, Sparkles } from 'lucide-react';
import { useDengoWhatsapp, useModule } from '../../../core/config/index.js';
import { Card } from '../../../core/ui/index.js';
import { useAiUsage } from '../api/ai-api.js';

export function AiBalanceCard() {
  const aiOn = useModule('ai');
  const usage = useAiUsage(aiOn);
  const whatsapp = useDengoWhatsapp(
    'Hola, quiero otro paquete de preguntas del asistente de Mise.',
  );
  if (!aiOn || !usage.data) return null;
  const { bought, used, remaining, costUsd, configured } = usage.data;
  const low = remaining <= AI_LOW_BALANCE;
  return (
    <Card variant="outlined" className="flex flex-col gap-3" aria-labelledby="ai-balance-title">
      <h2 id="ai-balance-title" className="flex items-center gap-2 text-lg font-bold">
        <Sparkles aria-hidden className="size-5 text-secondary" />
        Asistente de IA
      </h2>
      <dl className="grid grid-cols-3 gap-3 text-center">
        {[
          ['Compradas', bought],
          ['Usadas', used],
          ['Restantes', remaining],
        ].map(([label, value]) => (
          <div key={label} className="rounded-md bg-surface p-3">
            <dt className="text-sm text-secondary">{label}</dt>
            <dd className="text-2xl font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-secondary">
        Las preguntas se compran en paquetes de 100 y no vencen cada mes. Solo se descuentan las que
        responden con datos.{costUsd !== null && ` Costo acumulado: US$ ${costUsd}.`}
        {!configured && ' El asistente todavía no está configurado en el servidor.'}
      </p>
      {low && whatsapp && (
        <a
          href={whatsapp}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-12 items-center justify-center gap-2 self-start rounded-md bg-primary px-5 text-base font-semibold text-white no-underline hover:opacity-90"
        >
          <MessageCircle aria-hidden className="size-5" />
          {remaining === 0 ? 'Se acabaron: pedir otro paquete' : 'Pedir más preguntas'}
        </a>
      )}
    </Card>
  );
}
