import {
  FILE_NAME_HEADER,
  type ImportColumn,
  type ImportJobDto,
  type ImportKind,
  type ImportRowDto,
  type ImportRowStatus,
} from '@ghr/contracts';
import { api, apiBlob, query } from '@/lib/api-client';

const I = '/api/v1/imports';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export const importKeys = {
  list: (cursor?: string) => ['tenant', 'imports', 'list', cursor ?? ''] as const,
  job: (id: string) => ['tenant', 'imports', 'job', id] as const,
  columns: (kind: ImportKind) => ['tenant', 'imports', 'columns', kind] as const,
  rows: (id: string, status: string, cursor?: string) =>
    ['tenant', 'imports', 'rows', id, status, cursor ?? ''] as const,
};

/** Statuts d'un import encore en cours de traitement (suivi en direct) */
export const ACTIVE_STATUSES = ['SIMULATING', 'QUEUED', 'RUNNING'] as const;

export const importApi = {
  list: (cursor?: string) => api<Page<ImportJobDto>>(`${I}${query({ limit: 25, cursor })}`),
  job: (id: string) => api<ImportJobDto>(`${I}/${id}`),
  /** Colonnes du modèle, avec celles propres au client (éléments fixes, champs personnalisés) */
  columns: (kind: ImportKind) => api<ImportColumn[]>(`${I}/columns${query({ kind })}`),
  rows: (id: string, status: ImportRowStatus | '', cursor?: string) =>
    api<Page<ImportRowDto>>(
      `${I}/${id}/rows${query({ limit: 50, status: status || undefined, cursor })}`,
    ),
  create: (kind: ImportKind, file: File) =>
    api<ImportJobDto>(`${I}${query({ kind })}`, {
      method: 'POST',
      file,
      headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name) },
    }),
  run: (id: string) => api<ImportJobDto>(`${I}/${id}/run`, { method: 'POST' }),
  retry: (id: string) => api<ImportJobDto>(`${I}/${id}/retry`, { method: 'POST' }),
  cancel: (id: string) => api<ImportJobDto>(`${I}/${id}/cancel`, { method: 'POST' }),
  report: (id: string) => apiBlob(`${I}/${id}/report`),
};

/** Modèle CSV d'un import : en-têtes + une ligne d'exemple (« ; », BOM pour Excel) */
export function templateCsv(columns: readonly ImportColumn[]): Blob {
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const content = [
    columns.map((c) => c.key).join(';'),
    columns.map((c) => cell(c.example)).join(';'),
  ].join('\r\n');
  return new Blob([`\uFEFF${content}\r\n`], { type: 'text/csv;charset=utf-8' });
}

export { saveAs } from '@/lib/save-file';
