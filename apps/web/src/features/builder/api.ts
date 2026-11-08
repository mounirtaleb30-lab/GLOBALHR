import type { CreateCustomField, CustomFieldDto, CustomFormDto, FormLayout } from '@ghr/contracts';
import { api } from '@/lib/api-client';

const B = '/api/v1/builder';

export const builderKeys = {
  fields: (entity: string) => ['tenant', 'builder', 'fields', entity] as const,
  form: (entity: string) => ['tenant', 'builder', 'form', entity] as const,
};

export const builderApi = {
  fields: (entity: string) =>
    api<CustomFieldDto[]>(`${B}/fields?entity=${encodeURIComponent(entity)}`),
  createField: (body: CreateCustomField) =>
    api<CustomFieldDto>(`${B}/fields`, { method: 'POST', body }),
  updateField: (id: string, body: Record<string, unknown>) =>
    api<CustomFieldDto>(`${B}/fields/${id}`, { method: 'PATCH', body }),
  form: (entity: string) => api<CustomFormDto>(`${B}/forms/${entity}`),
  saveDraft: (entity: string, layout: FormLayout) =>
    api<CustomFormDto>(`${B}/forms/${entity}/draft`, { method: 'PUT', body: { layout } }),
  discardDraft: (entity: string) =>
    api<CustomFormDto>(`${B}/forms/${entity}/draft`, { method: 'DELETE' }),
  publish: (entity: string) =>
    api<CustomFormDto>(`${B}/forms/${entity}/publish`, { method: 'POST' }),
};
