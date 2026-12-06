// Dashboard y reportes (Docs/08 §2.10, H4 #24). Dueño: Deniscito.
import type {
  Dashboard,
  ReportInfo,
  ReportOptions,
  ReportResult,
} from '@mise/shared/contracts/reports';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiDownload, apiFetch } from '../../../core/api/index.js';

const REPORTS_KEY = ['reports'] as const;

/** Se actualiza cada 60 s (RF-150) */
export function useDashboard() {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'dashboard'],
    queryFn: () => apiFetch<Dashboard>('/dashboard/today'),
    refetchInterval: 60_000,
  });
}

export function useReportCatalog() {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'catalog'],
    queryFn: () => apiFetch<ReportInfo[]>('/reports'),
    staleTime: 5 * 60_000,
  });
}

export function useReportOptions() {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'options'],
    queryFn: () => apiFetch<ReportOptions>('/reports/options'),
    staleTime: 5 * 60_000,
  });
}

/** Filtros del reporte como querystring (solo los que tienen valor). */
export type ReportParams = Record<string, string>;

const qs = (params: ReportParams) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '')).toString();

export function useReport(code: string, params: ReportParams | null) {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'run', code, params],
    queryFn: () => apiFetch<ReportResult>(`/reports/${code}?${qs(params!)}`),
    enabled: params !== null,
    // Al cambiar un filtro la tabla anterior queda visible mientras llega la nueva
    placeholderData: keepPreviousData,
  });
}

export function exportReport(code: string, params: ReportParams, format: 'csv' | 'xlsx') {
  return apiDownload(`/reports/${code}/export?${qs({ ...params, format })}`, `${code}.${format}`);
}
