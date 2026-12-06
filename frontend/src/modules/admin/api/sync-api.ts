// Conflictos de sincronización (Docs/09 §6.4, Docs/08: /api/sync/conflicts).
import type { Conflict, ResolveConflictRequest } from '@mise/shared/contracts/sync';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../../core/api/index.js';

const KEY = ['sync', 'conflicts'] as const;

export function useConflicts(status: 'ABIERTO' | 'RESUELTO') {
  return useQuery({
    queryKey: [...KEY, status],
    queryFn: () => apiFetch<Conflict[]>(`/sync/conflicts?status=${status}`),
  });
}

/** Cuántos hay abiertos: insignia en el menú (se revisa cada minuto). */
export function useOpenConflictCount(enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'count'],
    queryFn: () => apiFetch<{ open: number }>('/sync/conflicts/count'),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useResolveConflict() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string } & ResolveConflictRequest) =>
      apiFetch<void>(`/sync/conflicts/${v.id}/resolve`, {
        method: 'POST',
        body: { resolution: v.resolution, note: v.note },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
