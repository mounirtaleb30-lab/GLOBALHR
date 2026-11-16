import type {
  Application,
  ApplicationCard,
  Candidate,
  CareersPage,
  ConvertResult,
  MyInterview,
  Opening,
  PublicOpening,
  RecruitmentSettings,
  RecruitmentStats,
  Requisition,
} from '@ghr/contracts';
import { api, apiBlob, query } from '@/lib/api-client';

const R = '/api/v1/recruitment';
const C = '/api/v1/careers';

export const recruitmentKeys = {
  all: ['tenant', 'recruitment'] as const,
  settings: ['tenant', 'recruitment', 'settings'] as const,
  stats: (q: object) => ['tenant', 'recruitment', 'stats', q] as const,
  requisitions: (scope: string) => ['tenant', 'recruitment', 'requisitions', scope] as const,
  openings: ['tenant', 'recruitment', 'openings'] as const,
  opening: (id: string) => ['tenant', 'recruitment', 'opening', id] as const,
  pipeline: (id: string) => ['tenant', 'recruitment', 'pipeline', id] as const,
  candidates: (q: string) => ['tenant', 'recruitment', 'candidates', q] as const,
  candidate: (id: string) => ['tenant', 'recruitment', 'candidate', id] as const,
  application: (id: string) => ['tenant', 'recruitment', 'application', id] as const,
  interviews: ['tenant', 'recruitment', 'interviews'] as const,
  contractTypes: ['tenant', 'recruitment', 'contract-types'] as const,
  users: (q: string) => ['tenant', 'recruitment', 'users', q] as const,
};

const send = <T>(path: string, method: 'POST' | 'PUT' | 'PATCH', body?: unknown) =>
  api<T>(path, { method, ...(body === undefined ? {} : { body }) });

export type Ref = { id: string; code: string; labels: Record<string, string> };

export const recruitmentApi = {
  settings: () => api<RecruitmentSettings>(`${R}/settings`),
  saveSettings: (body: object) => send<RecruitmentSettings>(`${R}/settings`, 'PUT', body),
  stats: (q: { from?: string; to?: string }) => api<RecruitmentStats>(`${R}/stats${query(q)}`),
  contractTypes: () => api<Ref[]>(`${R}/contract-types`),
  users: (q: string) => api<{ id: string; displayName: string }[]>(`${R}/users${query({ q })}`),

  requisitions: (scope: 'mine' | 'all') =>
    api<Requisition[]>(`${R}/requisitions${query({ scope })}`),
  createRequisition: (body: object) => send<Requisition>(`${R}/requisitions`, 'POST', body),
  cancelRequisition: (id: string) => send<Requisition>(`${R}/requisitions/${id}/cancel`, 'POST'),
  closeRequisition: (id: string) => send<Requisition>(`${R}/requisitions/${id}/close`, 'POST'),

  openings: () => api<Opening[]>(`${R}/openings`),
  opening: (id: string) => api<Opening>(`${R}/openings/${id}`),
  createOpening: (body: object) => send<Opening>(`${R}/openings`, 'POST', body),
  updateOpening: (id: string, body: object) => send<Opening>(`${R}/openings/${id}`, 'PATCH', body),
  setOpeningStatus: (id: string, action: 'publish' | 'close') =>
    send<Opening>(`${R}/openings/${id}/${action}`, 'POST'),
  pipeline: (id: string) => api<ApplicationCard[]>(`${R}/openings/${id}/pipeline`),

  candidates: (q: string) => api<Candidate[]>(`${R}/candidates${query({ q })}`),
  candidate: (id: string) => api<Candidate>(`${R}/candidates/${id}`),
  createCandidate: (body: object) => send<Candidate>(`${R}/candidates`, 'POST', body),
  applyCandidate: (id: string, openingId: string) =>
    send<Candidate>(`${R}/candidates/${id}/applications`, 'POST', { openingId }),
  uploadCv: (id: string, file: File) =>
    api<Candidate>(`${R}/candidates/${id}/cv`, {
      method: 'PUT',
      file,
      headers: { 'X-File-Name': encodeURIComponent(file.name) },
    }),
  cv: (id: string) => apiBlob(`${R}/candidates/${id}/cv`),
  anonymize: (id: string) => send<Candidate>(`${R}/candidates/${id}/anonymize`, 'POST'),

  application: (id: string) => api<Application>(`${R}/applications/${id}`),
  move: (id: string, body: object) =>
    send<Application>(`${R}/applications/${id}/move`, 'POST', body),
  reject: (id: string, body: object) =>
    send<Application>(`${R}/applications/${id}/reject`, 'POST', body),
  schedule: (id: string, body: object) =>
    send<Application>(`${R}/applications/${id}/interviews`, 'POST', body),
  cancelInterview: (id: string, interviewId: string) =>
    send<Application>(`${R}/applications/${id}/interviews/${interviewId}/cancel`, 'POST'),
  myInterviews: () => api<MyInterview[]>(`${R}/interviews/mine`),
  evaluate: (interviewId: string, body: object) =>
    send<Application>(`${R}/interviews/${interviewId}/evaluation`, 'POST', body),

  propose: (id: string, body: object) =>
    send<Application>(`${R}/applications/${id}/offer`, 'POST', body),
  cancelOffer: (id: string) => send<Application>(`${R}/applications/${id}/offer/cancel`, 'POST'),
  respond: (id: string, accepted: boolean) =>
    send<Application>(`${R}/applications/${id}/offer/response`, 'POST', { accepted }),
  letter: (id: string) => apiBlob(`${R}/applications/${id}/offer/letter`),
  convert: (id: string, inviteAccount: boolean) =>
    send<ConvertResult>(`${R}/applications/${id}/convert`, 'POST', { inviteAccount }),
};

/** Page carrière publique (sans session) */
export const careersApi = {
  page: (tenant: string) =>
    api<CareersPage>(`${C}/${encodeURIComponent(tenant)}`, { noRefresh: true }),
  opening: (tenant: string, id: string) =>
    api<PublicOpening>(`${C}/${encodeURIComponent(tenant)}/openings/${id}`, { noRefresh: true }),
  apply: (tenant: string, id: string, body: object) =>
    api<{ uploadToken: string }>(`${C}/${encodeURIComponent(tenant)}/openings/${id}/apply`, {
      method: 'POST',
      body,
      noRefresh: true,
    }),
  uploadCv: (tenant: string, token: string, file: File) =>
    api<void>(`${C}/${encodeURIComponent(tenant)}/cv`, {
      method: 'PUT',
      file,
      noRefresh: true,
      headers: { 'X-Upload-Token': token, 'X-File-Name': encodeURIComponent(file.name) },
    }),
};
