// Asistente de IA (Docs/08 §2.12, Docs/10). Dueño: Deniscito.
import type { AiAnswer, AiUsage, AskRequest, RecentQuery } from '@mise/shared/contracts/ai';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../../core/api/index.js';

const AI_KEY = ['ai'] as const;

export function useAiUsage() {
  return useQuery({
    queryKey: [...AI_KEY, 'usage'],
    queryFn: () => apiFetch<AiUsage>('/ai/usage'),
  });
}

export function useRecentQueries(enabled: boolean) {
  return useQuery({
    queryKey: [...AI_KEY, 'recent'],
    queryFn: () => apiFetch<RecentQuery[]>('/ai/queries'),
    enabled,
  });
}

/** Pregunta al asistente; al terminar se refrescan el saldo y las recientes */
export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AskRequest) => apiFetch<AiAnswer>('/ai/ask', { method: 'POST', body }),
    onSettled: () => qc.invalidateQueries({ queryKey: AI_KEY }),
  });
}

/** Repite una consulta reciente con datos de hoy (no gasta saldo) */
export function useRerun() {
  return useMutation({
    mutationFn: (id: string) => apiFetch<AiAnswer>(`/ai/queries/${id}/run`, { method: 'POST' }),
  });
}
