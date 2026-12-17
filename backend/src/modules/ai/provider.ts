// Proveedor de LLM desacoplado (Docs/10 §2.1, RF-201). El asistente habla con `LlmProvider`; la
// implementación de Anthropic es la única por ahora. Las pruebas inyectan un proveedor falso.
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '../../core/env.js';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const emptyUsage = (): LlmUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

export interface LlmTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface LlmReply {
  text: string;
  toolCalls: ToolCall[];
  usage: LlmUsage;
  /** Contenido tal cual lo devolvió el proveedor, para reenviarlo sin cambios en el siguiente paso */
  raw: unknown;
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

export type LlmMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  /** Respuesta del modelo en un paso anterior de esta misma pregunta */
  | { role: 'reply'; reply: LlmReply }
  | { role: 'tool_results'; results: ToolResult[] };

export interface SystemPart {
  text: string;
  /** Marca el final de la parte fija (prompt caching) */
  cache?: boolean;
}

export interface LlmRequest {
  system: SystemPart[];
  messages: LlmMessage[];
  tools: LlmTool[];
  maxTokens: number;
}

export interface LlmProvider {
  readonly model: string;
  chat(req: LlmRequest): Promise<LlmReply>;
}

/** El proveedor falló: credencial, saturación, red o tiempo. Nunca gasta saldo. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly kind: 'AUTH' | 'BUSY' | 'OTHER',
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

function toAnthropicMessages(messages: LlmMessage[]): Anthropic.MessageParam[] {
  return messages.map((m): Anthropic.MessageParam => {
    switch (m.role) {
      case 'user':
      case 'assistant':
        return { role: m.role, content: m.content };
      case 'reply':
        return { role: 'assistant', content: m.reply.raw as Anthropic.ContentBlockParam[] };
      case 'tool_results':
        return {
          role: 'user',
          content: m.results.map((r) => ({
            type: 'tool_result' as const,
            tool_use_id: r.id,
            content: r.content,
            ...(r.isError ? { is_error: true } : {}),
          })),
        };
    }
  });
}

export function anthropicProvider(apiKey: string, model: string): LlmProvider {
  const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
  return {
    model,
    async chat(req) {
      try {
        // Sin `thinking` ni `effort`: cada modelo usa su valor por defecto (Haiku 5.5 razona en
        // modo adaptativo) y así un AI_MODEL distinto nunca falla por un parámetro que no acepta.
        const response = await client.messages.create({
          model,
          max_tokens: req.maxTokens,
          system: req.system.map((p) => ({
            type: 'text' as const,
            text: p.text,
            ...(p.cache ? { cache_control: { type: 'ephemeral' as const } } : {}),
          })),
          tools: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
          })),
          messages: toAnthropicMessages(req.messages),
        });
        const text = response.content
          .filter((c): c is Anthropic.TextBlock => c.type === 'text')
          .map((c) => c.text)
          .join('\n')
          .trim();
        const toolCalls = response.content
          .filter((c): c is Anthropic.ToolUseBlock => c.type === 'tool_use')
          .map((c) => ({ id: c.id, name: c.name, input: c.input }));
        return {
          text,
          toolCalls,
          raw: response.content,
          usage: {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
            cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
          },
        };
      } catch (error) {
        if (
          error instanceof Anthropic.AuthenticationError ||
          error instanceof Anthropic.PermissionDeniedError
        )
          throw new LlmError('La llave del asistente no es válida. Avísale a DENGO.', 'AUTH');
        if (
          error instanceof Anthropic.RateLimitError ||
          error instanceof Anthropic.InternalServerError
        )
          throw new LlmError('El asistente está saturado. Intenta de nuevo en un minuto.', 'BUSY');
        if (error instanceof Anthropic.APIError)
          throw new LlmError(
            `El asistente no respondió (${error.status ?? 'sin estado'}).`,
            'OTHER',
          );
        throw new LlmError('No se pudo conectar con el asistente. Intenta de nuevo.', 'OTHER');
      }
    },
  };
}

/** Proveedor según el .env; null si el asistente no está configurado (Docs/10 §2.1). */
export function providerFromEnv(
  env: Pick<Env, 'AI_PROVIDER' | 'AI_MODEL' | 'AI_API_KEY'>,
): LlmProvider | null {
  if (!env.AI_PROVIDER || !env.AI_MODEL || !env.AI_API_KEY) return null;
  if (env.AI_PROVIDER.toLowerCase() !== 'anthropic') return null;
  return anthropicProvider(env.AI_API_KEY, env.AI_MODEL);
}
