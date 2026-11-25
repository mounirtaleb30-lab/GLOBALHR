'use client';

import type {
  Report,
  ReportCatalog,
  ReportDataset,
  ReportDefinition,
  ReportInput,
  ReportResult,
  ReportScheduleInput,
} from '@ghr/contracts';
import { api, apiBlob } from '@/lib/api-client';
import { DOMAIN_STYLE } from '@/features/analytics/theme';

export const R = '/api/v1/reports';

export const reportKeys = {
  all: ['tenant', 'reports'] as const,
  list: ['tenant', 'reports', 'list'] as const,
  catalog: ['tenant', 'reports', 'catalog'] as const,
  one: (id: string) => ['tenant', 'reports', 'one', id] as const,
  run: (id: string) => ['tenant', 'reports', 'run', id] as const,
  preview: (definition: unknown) => ['tenant', 'reports', 'preview', definition] as const,
};

export const reportsApi = {
  catalog: () => api<ReportCatalog>(`${R}/catalog`),
  list: () => api<Report[]>(R),
  get: (id: string) => api<Report>(`${R}/${id}`),
  save: (id: string | null, body: ReportInput) =>
    api<Report>(id ? `${R}/${id}` : R, { method: id ? 'PUT' : 'POST', body }),
  remove: (id: string) => api<void>(`${R}/${id}`, { method: 'DELETE' }),
  run: (id: string) => api<ReportResult>(`${R}/${id}/run`, { method: 'POST' }),
  preview: (definition: ReportDefinition) =>
    api<ReportResult>(`${R}/preview`, { method: 'POST', body: { definition } }),
  export: (id: string, labels: Record<string, string>) =>
    apiBlob(`${R}/${id}/export`, { method: 'POST', body: { labels } }),
  schedule: (id: string, body: ReportScheduleInput) =>
    api<Report>(`${R}/${id}/schedule`, { method: 'PUT', body }),
  unschedule: (id: string) => api<void>(`${R}/${id}/schedule`, { method: 'DELETE' }),
};

/** Couleur et icône d'une source (celles du domaine du tableau de bord) */
export const DATASET_STYLE: Record<
  ReportDataset,
  (typeof DOMAIN_STYLE)[keyof typeof DOMAIN_STYLE]
> = {
  EMPLOYEES: DOMAIN_STYLE.WORKFORCE,
  ABSENCES: DOMAIN_STYLE.ABSENCE,
  LEAVE_BALANCES: DOMAIN_STYLE.ABSENCE,
  OVERTIME: DOMAIN_STYLE.TIME,
  PAYROLL: DOMAIN_STYLE.PAYROLL,
  TRAINING: DOMAIN_STYLE.TRAINING,
  REVIEWS: DOMAIN_STYLE.PERFORMANCE,
  TALENT: DOMAIN_STYLE.TALENT,
  APPLICATIONS: DOMAIN_STYLE.RECRUITMENT,
};
