import type {
  Campaign,
  CampaignPreview,
  ReviewAnswers,
  ReviewDetail,
  ReviewSummary,
  ReviewTemplate,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const P = '/api/v1/performance';
const R = `${P}/reviews`;

export const performanceKeys = {
  templates: ['tenant', 'performance', 'templates'] as const,
  campaigns: ['tenant', 'performance', 'campaigns'] as const,
  campaign: (id: string) => ['tenant', 'performance', 'campaign', id] as const,
  preview: (id: string) => ['tenant', 'performance', 'campaign', id, 'preview'] as const,
  campaignReviews: (id: string) => ['tenant', 'performance', 'campaign', id, 'reviews'] as const,
  reviews: (scope: string) => ['tenant', 'performance', 'reviews', scope] as const,
  review: (id: string) => ['tenant', 'performance', 'review', id] as const,
};

const send = <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) =>
  api<T>(path, { method, ...(body === undefined ? {} : { body }) });

export const performanceApi = {
  templates: () => api<ReviewTemplate[]>(`${P}/templates`),
  saveTemplate: (id: string | null, body: object) =>
    id
      ? send<ReviewTemplate>(`${P}/templates/${id}`, 'PATCH', body)
      : send<ReviewTemplate>(`${P}/templates`, 'POST', body),
  campaigns: () => api<Campaign[]>(`${P}/campaigns`),
  campaign: (id: string) => api<Campaign>(`${P}/campaigns/${id}`),
  saveCampaign: (id: string | null, body: object) =>
    id
      ? send<Campaign>(`${P}/campaigns/${id}`, 'PATCH', body)
      : send<Campaign>(`${P}/campaigns`, 'POST', body),
  preview: (id: string) => api<CampaignPreview>(`${P}/campaigns/${id}/preview`),
  launch: (id: string) => send<Campaign>(`${P}/campaigns/${id}/launch`, 'POST'),
  close: (id: string) => send<Campaign>(`${P}/campaigns/${id}/close`, 'POST'),
  campaignReviews: (id: string) => api<ReviewSummary[]>(`${P}/campaigns/${id}/reviews`),

  reviews: (scope: 'mine' | 'team' | 'all') => api<ReviewSummary[]>(`${R}${query({ scope })}`),
  review: (id: string) => api<ReviewDetail>(`${R}/${id}`),
  saveAnswers: (id: string, party: 'self' | 'manager', answers: ReviewAnswers) =>
    send<ReviewDetail>(`${R}/${id}/${party}`, 'PUT', { answers }),
  submit: (id: string, party: 'self' | 'manager') =>
    send<ReviewDetail>(`${R}/${id}/${party}/submit`, 'POST'),
  hr: (id: string, decision: 'APPROVE' | 'RETURN', comment: string | null) =>
    send<ReviewDetail>(`${R}/${id}/hr`, 'POST', { decision, comment }),
  sign: (id: string, comment: string | null) =>
    send<ReviewDetail>(`${R}/${id}/sign`, 'POST', { comment }),
  // Processus ADR-086 : objectifs, entretien
  submitObjectives: (id: string) => send<ReviewDetail>(`${R}/${id}/objectives/submit`, 'POST'),
  validateObjectives: (id: string) => send<ReviewDetail>(`${R}/${id}/objectives/validate`, 'POST'),
  returnObjectives: (id: string, comment: string) =>
    send<ReviewDetail>(`${R}/${id}/objectives/return`, 'POST', { comment }),
  planInterview: (
    id: string,
    body: { scheduledAt: string; mode: string; location: string | null },
  ) => send<ReviewDetail>(`${R}/${id}/interview/plan`, 'POST', body),
  saveInterview: (id: string, body: object) =>
    send<ReviewDetail>(`${R}/${id}/interview`, 'PUT', body),
  assignEvaluator: (id: string, evaluatorUserId: string) =>
    send<ReviewDetail>(`${R}/${id}/evaluator`, 'PATCH', { evaluatorUserId }),
  addObjective: (id: string, body: object) =>
    send<ReviewDetail>(`${R}/${id}/objectives`, 'POST', body),
  updateObjective: (id: string, objectiveId: string, body: object) =>
    send<ReviewDetail>(`${R}/${id}/objectives/${objectiveId}`, 'PATCH', body),
  removeObjective: (id: string, objectiveId: string) =>
    send<ReviewDetail>(`${R}/${id}/objectives/${objectiveId}`, 'DELETE'),
  addAction: (id: string, body: object) => send<ReviewDetail>(`${R}/${id}/actions`, 'POST', body),
  updateAction: (id: string, actionId: string, body: object) =>
    send<ReviewDetail>(`${R}/${id}/actions/${actionId}`, 'PATCH', body),
  removeAction: (id: string, actionId: string) =>
    send<ReviewDetail>(`${R}/${id}/actions/${actionId}`, 'DELETE'),
};
