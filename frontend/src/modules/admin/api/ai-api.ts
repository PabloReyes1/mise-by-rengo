// Saldo del asistente de IA para la administración (Docs/08 §2.12, Docs/10 §8).
import type { AiUsage } from '@mise/shared/contracts/ai';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../../core/api/index.js';

export function useAiUsage(enabled: boolean) {
  return useQuery({
    queryKey: ['ai', 'usage'],
    queryFn: () => apiFetch<AiUsage>('/ai/usage'),
    enabled,
  });
}
