import type {
  AssessSkill,
  AttestationSettings,
  Course,
  EmployeeSkill,
  EvaluationTask,
  MyTraining,
  Questionnaire,
  Skill,
  SkillCategory,
  TrainingDomain,
  TrainingPlan,
  TrainingProvider,
  TrainingReason,
  TrainingRequest,
  TrainingSession,
  TrainingSessionDetail,
} from '@ghr/contracts';
import { api, apiBlob, query } from '@/lib/api-client';

const T = '/api/v1/training';
const A = '/api/v1/account';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export const trainingKeys = {
  domains: ['tenant', 'training', 'domains'] as const,
  providers: ['tenant', 'training', 'providers'] as const,
  reasons: ['tenant', 'training', 'reasons'] as const,
  questionnaires: ['tenant', 'training', 'questionnaires'] as const,
  courses: (all: boolean) => ['tenant', 'training', 'courses', all] as const,
  sessions: (params: object) => ['tenant', 'training', 'sessions', params] as const,
  session: (id: string) => ['tenant', 'training', 'session', id] as const,
  requests: (params: object) => ['tenant', 'training', 'requests', params] as const,
  plans: (year: number) => ['tenant', 'training', 'plans', year] as const,
  attestation: ['tenant', 'training', 'attestation'] as const,
  mine: ['tenant', 'training', 'mine'] as const,
  evaluations: ['tenant', 'training', 'evaluations'] as const,
  categories: ['tenant', 'skills', 'categories'] as const,
  skills: ['tenant', 'skills', 'list'] as const,
  employeeSkills: (employeeId: string) => ['tenant', 'skills', 'employee', employeeId] as const,
};

const send = <R>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) =>
  api<R>(path, { method, ...(body === undefined ? {} : { body }) });

export const trainingApi = {
  domains: () => api<TrainingDomain[]>(`${T}/domains`),
  saveDomain: (id: string | null, body: object) =>
    id
      ? send<TrainingDomain>(`${T}/domains/${id}`, 'PATCH', body)
      : send<TrainingDomain>(`${T}/domains`, 'POST', body),
  providers: () => api<TrainingProvider[]>(`${T}/providers`),
  saveProvider: (id: string | null, body: object) =>
    id
      ? send<TrainingProvider>(`${T}/providers/${id}`, 'PATCH', body)
      : send<TrainingProvider>(`${T}/providers`, 'POST', body),
  reasons: () => api<TrainingReason[]>(`${T}/reasons`),
  saveReason: (id: string | null, body: object) =>
    id
      ? send<TrainingReason>(`${T}/reasons/${id}`, 'PATCH', body)
      : send<TrainingReason>(`${T}/reasons`, 'POST', body),
  installReasons: () => send<TrainingReason[]>(`${T}/reasons/standard`, 'POST'),
  questionnaires: () => api<Questionnaire[]>(`${T}/questionnaires`),
  saveQuestionnaire: (id: string | null, body: object) =>
    id
      ? send<Questionnaire>(`${T}/questionnaires/${id}`, 'PATCH', body)
      : send<Questionnaire>(`${T}/questionnaires`, 'POST', body),
  courses: (all: boolean) => api<Course[]>(`${T}/courses${all ? '?all=true' : ''}`),
  saveCourse: (id: string | null, body: object) =>
    id
      ? send<Course>(`${T}/courses/${id}`, 'PATCH', body)
      : send<Course>(`${T}/courses`, 'POST', body),
  attestation: () => api<AttestationSettings>(`${T}/settings/attestation`),
  saveAttestation: (body: AttestationSettings) =>
    send<AttestationSettings>(`${T}/settings/attestation`, 'PUT', body),
  previewAttestation: (body: AttestationSettings) =>
    apiBlob(`${T}/settings/attestation/preview`, { method: 'POST', body }),

  sessions: (p: { companyId?: string; status?: string; year?: number }) =>
    api<TrainingSession[]>(`${T}/sessions${query(p)}`),
  session: (id: string) => api<TrainingSessionDetail>(`${T}/sessions/${id}`),
  createSession: (body: object) => send<TrainingSessionDetail>(`${T}/sessions`, 'POST', body),
  updateSession: (id: string, body: object) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}`, 'PATCH', body),
  confirmSession: (id: string) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}/confirm`, 'POST'),
  cancelSession: (id: string, reason: string) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}/cancel`, 'POST', { reason }),
  completeSession: (id: string) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}/complete`, 'POST'),
  enroll: (id: string, body: { employmentId: string; requestId?: string | null }) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}/participants`, 'POST', body),
  unenroll: (id: string, participantId: string) =>
    send<TrainingSessionDetail>(`${T}/sessions/${id}/participants/${participantId}`, 'DELETE'),
  attendance: (id: string, participantId: string, body: object) =>
    send<TrainingSessionDetail>(
      `${T}/sessions/${id}/participants/${participantId}/attendance`,
      'PUT',
      body,
    ),
  attestationPdf: (participantId: string) =>
    apiBlob(`${T}/participants/${participantId}/attestation`),

  requests: (p: { status?: string; companyId?: string; cursor?: string }) =>
    api<Page<TrainingRequest>>(`${T}/requests${query({ limit: 50, ...p })}`),
  createRequest: (body: object) => send<TrainingRequest>(`${T}/requests`, 'POST', body),
  withdrawRequest: (id: string) => send<TrainingRequest>(`${T}/requests/${id}/withdraw`, 'POST'),
  cancelRequest: (id: string) => send<TrainingRequest>(`${T}/requests/${id}/cancel`, 'POST'),

  plans: (year: number) => api<TrainingPlan[]>(`${T}/plans?year=${year}`),
  createPlan: (body: object) => send<TrainingPlan>(`${T}/plans`, 'POST', body),
  updatePlan: (id: string, body: object) => send<TrainingPlan>(`${T}/plans/${id}`, 'PATCH', body),

  mine: () => api<MyTraining[]>(`${A}/trainings`),
  myAttestation: (participantId: string) => apiBlob(`${A}/trainings/${participantId}/attestation`),
  evaluations: () => api<EvaluationTask[]>(`${A}/training-evaluations`),
  submitEvaluation: (id: string, answers: Record<string, unknown>) =>
    send<EvaluationTask[]>(`${A}/training-evaluations/${id}`, 'POST', { answers }),

  categories: () => api<SkillCategory[]>('/api/v1/skills/categories'),
  saveCategory: (id: string | null, body: object) =>
    id
      ? send<SkillCategory>(`/api/v1/skills/categories/${id}`, 'PATCH', body)
      : send<SkillCategory>('/api/v1/skills/categories', 'POST', body),
  skills: () => api<Skill[]>('/api/v1/skills'),
  saveSkill: (id: string | null, body: object) =>
    id
      ? send<Skill>(`/api/v1/skills/${id}`, 'PATCH', body)
      : send<Skill>('/api/v1/skills', 'POST', body),
  employeeSkills: (employeeId: string) =>
    api<EmployeeSkill[]>(`/api/v1/employees/${employeeId}/skills`),
  assessSkill: (employeeId: string, body: AssessSkill) =>
    send<EmployeeSkill[]>(`/api/v1/employees/${employeeId}/skills`, 'POST', body),
  removeSkill: (employeeId: string, skillId: string, source: 'SELF' | 'ASSESSED') =>
    send<EmployeeSkill[]>(
      `/api/v1/employees/${employeeId}/skills/${skillId}?source=${source}`,
      'DELETE',
    ),
};
