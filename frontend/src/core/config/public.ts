// GET /api/config/public: lo que la PWA necesita antes de iniciar sesión. Al llegar, aplica el tema.
import type { PublicConfig } from '@mise/shared/contracts/config';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { apiFetch } from '../api/index.js';
import { applyTheme } from '../../styles/themes/apply-theme.js';

export const PUBLIC_CONFIG_KEY = ['config', 'public'] as const;

export function usePublicConfig() {
  const query = useQuery({
    queryKey: PUBLIC_CONFIG_KEY,
    queryFn: () => apiFetch<PublicConfig>('/config/public'),
    staleTime: 5 * 60_000,
  });
  const data = query.data;
  useEffect(() => {
    if (data) applyTheme(data.themeId, data.colorPrimaryOverride);
  }, [data]);
  return query;
}
