// Reportes › Asistente (Docs/10 §9, RF-200 a RF-206): preguntas en lenguaje natural con respuestas
// en KPIs, gráficas y tablas. La conversación vive solo en esta pantalla (PA-032): al salir se borra.
import {
  AI_HISTORY_TURNS,
  AI_LOW_BALANCE,
  AI_NO_BALANCE_MESSAGE,
  type AiAnswer,
  type HistoryTurn,
} from '@mise/shared/contracts/ai';
import { History, MessageCircle, RotateCcw, Send, Sparkles, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../../../core/api/index.js';
import { PlanUpgrade, useDengoWhatsapp, useModule } from '../../../core/config/index.js';
import { useConnectivity } from '../../../core/offline/index.js';
import { hasPermission, useSession } from '../../../core/session/index.js';
import { Button, Card, TextArea, cx } from '../../../core/ui/index.js';
import { useAiUsage, useAsk, useRecentQueries, useRerun } from '../api/ai-api.js';
import { AiBlocks } from '../components/AiBlocks.js';

const SUGGESTED = [
  '¿Cuánto vendí esta semana comparado con la anterior?',
  '¿Cuáles fueron los 5 platillos más vendidos este mes?',
  '¿A qué hora vendo más los sábados?',
  '¿Cuánto tarda la cocina en promedio?',
];

interface Turn {
  question: string;
  answer?: AiAnswer;
  /** Repetida desde "Consultas recientes" (no gasta) */
  rerun?: boolean;
  error?: string;
}

/** Negritas (**x**) dentro de una línea, sin HTML del modelo */
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );
}

/** Resumen del modelo: párrafos y listas con "- " (markdown sencillo, Docs/10 §3.2) */
function Summary({ text }: { text: string }) {
  const blocks = text.split(/\n\s*\n/).filter((b) => b.trim());
  return (
    <div className="flex flex-col gap-2 text-base">
      {blocks.map((b, i) => {
        const lines = b.split('\n').filter((l) => l.trim());
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l)))
          return (
            <ul key={i} className="flex list-disc flex-col gap-1 pl-6">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ''))}</li>
              ))}
            </ul>
          );
        return <p key={i}>{inline(lines.join(' ').replace(/^#+\s*/, ''))}</p>;
      })}
    </div>
  );
}

function AnswerCard({
  turn,
  onFollowUp,
  disabled,
}: {
  turn: Turn;
  onFollowUp: (q: string) => void;
  disabled: boolean;
}) {
  const a = turn.answer;
  return (
    <article className="flex flex-col gap-4">
      <p className="self-end rounded-md bg-primary px-4 py-3 text-base text-white">
        <span className="sr-only">Tu pregunta: </span>
        {turn.question}
      </p>
      {turn.error && (
        <p role="alert" className="rounded-md border-l-4 border-error bg-surface p-3 text-base">
          {turn.error}
        </p>
      )}
      {a && (
        <Card variant="outlined" className="flex flex-col gap-4">
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <Sparkles aria-hidden className="size-5 shrink-0 text-secondary" />
            {a.title}
          </h3>
          {turn.rerun && (
            <p className="text-sm text-secondary">
              Consulta repetida con los datos de hoy. El texto del análisis no se repite y no se
              descontó de tu saldo.
            </p>
          )}
          {a.summary && <Summary text={a.summary} />}
          <AiBlocks blocks={a.blocks} />
          {a.queries.length > 0 && (
            <details className="text-sm text-secondary">
              <summary className="flex min-h-12 cursor-pointer items-center font-semibold">
                Cómo lo calculé
              </summary>
              <ol className="flex list-decimal flex-col gap-1 pl-6">
                {a.queries.map((q) => (
                  <li key={q.id}>
                    {q.purpose || 'Consulta'} ·{' '}
                    {q.error ? 'no se pudo usar' : `${q.rowCount} filas`}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {a.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {a.suggestions.map((s) => (
                <Button key={s} variant="outline" disabled={disabled} onClick={() => onFollowUp(s)}>
                  {s}
                </Button>
              ))}
            </div>
          )}
        </Card>
      )}
    </article>
  );
}

function NoBalance() {
  const whatsapp = useDengoWhatsapp(
    'Hola, quiero otro paquete de preguntas del asistente de Mise.',
  );
  return (
    <Card variant="outlined" className="flex flex-col gap-3" role="status">
      <p className="text-base font-semibold">{AI_NO_BALANCE_MESSAGE}</p>
      <p className="text-sm text-secondary">
        Puedes seguir repitiendo tus consultas recientes sin gastar preguntas.
      </p>
      {whatsapp && (
        <a
          href={whatsapp}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-12 items-center justify-center gap-2 self-start rounded-md bg-primary px-5 text-base font-semibold text-white no-underline hover:opacity-90"
        >
          <MessageCircle aria-hidden className="size-5" />
          Pedir preguntas a DENGO
        </a>
      )}
    </Card>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') return 'El asistente necesita internet.';
    return error.message;
  }
  return 'No se pudo completar la pregunta. Intenta de nuevo.';
}

export function AssistantPage() {
  const session = useSession();
  const aiOn = useModule('ai');
  const allowed = hasPermission(session, 'ai.chat') && hasPermission(session, 'reports.view');
  const offline = useConnectivity() === 'offline';
  const usage = useAiUsage();
  const recent = useRecentQueries(aiOn && allowed);
  const ask = useAsk();
  const rerun = useRerun();
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [turns.length]);

  if (!aiOn) return <PlanUpgrade module="ai" />;
  if (!allowed)
    return <p className="text-base text-secondary">Tu usuario no puede usar el asistente.</p>;

  const remaining = usage.data?.remaining;
  const noBalance = remaining === 0;
  const busy = ask.isPending || rerun.isPending;
  const disabled = busy || offline || noBalance || usage.data?.configured === false;

  function send(text: string) {
    const q = text.trim();
    if (q.length < 3 || disabled) return;
    // Seguimiento: las últimas preguntas con su resumen y sus consultas (solo en memoria)
    const history: HistoryTurn[] = turns
      .filter((t) => t.answer && !t.rerun)
      .slice(-AI_HISTORY_TURNS)
      .map((t) => ({
        question: t.question,
        summary: t.answer!.summary,
        queries: t
          .answer!.queries.filter((x) => !x.error)
          .map(({ purpose, sql }) => ({ purpose, sql })),
      }));
    setQuestion('');
    setTurns((all) => [...all, { question: q }]);
    const update = (patch: Partial<Turn>) =>
      setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, ...patch } : t)));
    ask.mutate(
      { question: q, history },
      {
        onSuccess: (answer) => update({ answer }),
        onError: (e) => update({ error: errorMessage(e) }),
      },
    );
  }

  function repeat(id: string, text: string) {
    if (busy || offline) return;
    setTurns((all) => [...all, { question: text, rerun: true }]);
    const update = (patch: Partial<Turn>) =>
      setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, ...patch } : t)));
    rerun.mutate(id, {
      onSuccess: (answer) => update({ answer }),
      onError: (e) => update({ error: errorMessage(e) }),
    });
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(question);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <section aria-label="Conversación con el asistente" className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">Asistente</h1>
          <p className="text-base text-secondary">
            Necesita internet. Las respuestas se calculan con los datos de tu restaurante; revisa la
            tabla.
          </p>
        </div>

        {usage.data?.configured === false && (
          <p
            role="status"
            className="rounded-md border-l-4 border-warning bg-surface p-3 text-base"
          >
            El asistente no está configurado en este servidor. Avísale a DENGO.
          </p>
        )}
        {noBalance && <NoBalance />}

        {turns.length === 0 && !noBalance && (
          <div className="flex flex-col gap-3">
            <p className="text-base font-semibold">Prueba con una de estas preguntas:</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {SUGGESTED.map((s) => (
                <Button
                  key={s}
                  variant="outline"
                  className="justify-start text-left"
                  disabled={disabled}
                  onClick={() => send(s)}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-6" aria-live="polite">
          {turns.map((t, i) => (
            <AnswerCard key={i} turn={t} onFollowUp={send} disabled={disabled} />
          ))}
          {busy && (
            <p role="status" className="flex items-center gap-2 text-base text-secondary">
              <Sparkles aria-hidden className="size-5 animate-pulse" />
              Revisando tus datos…
            </p>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={submit}
          className="sticky bottom-0 flex flex-col gap-2 bg-background pt-2 pb-3"
        >
          {offline && (
            <p className="flex items-center gap-2 text-base font-semibold">
              <WifiOff aria-hidden className="size-5" />
              El asistente necesita internet
            </p>
          )}
          <div className="flex items-end gap-2">
            <TextArea
              label="Tu pregunta"
              rows={2}
              maxLength={500}
              value={question}
              disabled={disabled}
              placeholder="Pregunta sobre tus ventas, la cocina o la caja"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(question);
                }
              }}
              className="flex-1"
            />
            <Button
              type="submit"
              size="lg"
              loading={ask.isPending}
              disabled={disabled || question.trim().length < 3}
              icon={<Send aria-hidden className="size-5" />}
            >
              Preguntar
            </Button>
          </div>
          {remaining !== undefined && remaining > 0 && remaining <= AI_LOW_BALANCE && (
            <p className="text-sm font-semibold">
              Te quedan {remaining} {remaining === 1 ? 'pregunta' : 'preguntas'}.
            </p>
          )}
        </form>
      </section>

      <aside aria-label="Consultas recientes" className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <History aria-hidden className="size-5" />
          Consultas recientes
        </h2>
        <p className="text-sm text-secondary">
          Repítelas con los datos de hoy sin gastar preguntas.
        </p>
        {recent.data && recent.data.length === 0 && (
          <p className="text-base text-secondary">Todavía no hay consultas.</p>
        )}
        <ul className="flex flex-col divide-y divide-surface rounded-md border border-surface">
          {recent.data?.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                disabled={busy || offline}
                onClick={() => repeat(r.id, r.question)}
                className={cx(
                  'flex min-h-12 w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-surface',
                  (busy || offline) && 'cursor-not-allowed text-accent',
                )}
              >
                <RotateCcw aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{r.question}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
