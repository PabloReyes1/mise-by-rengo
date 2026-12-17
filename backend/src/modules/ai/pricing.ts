// Precio de los modelos en USD por millón de tokens (Docs/10 §7), verificado el 2026-12-17.
// Caché: leer cuesta el 10 % de la entrada y escribir el 125 %. Un modelo que no esté aquí guarda
// los tokens con cost_usd = null (SC-84); se agrega aquí cuando DENGO cambie de modelo.
import type { LlmUsage } from './provider.js';

const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-haiku-4-5': { input: 1, output: 5 },
};

/** Costo en USD de lo que gastó una pregunta; null si el modelo no tiene precio. */
export function costUsd(model: string, usage: LlmUsage): number | null {
  const price = PRICES[model];
  if (!price) return null;
  const perToken = (usd: number) => usd / 1_000_000;
  return (
    usage.inputTokens * perToken(price.input) +
    usage.cacheReadTokens * perToken(price.input) * 0.1 +
    usage.cacheWriteTokens * perToken(price.input) * 1.25 +
    usage.outputTokens * perToken(price.output)
  );
}
