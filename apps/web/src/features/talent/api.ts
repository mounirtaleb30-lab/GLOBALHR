import type {
  FeedbackRequest,
  FeedbackResults,
  FeedbackTask,
  FeedbackTemplate,
  MobilityWish,
  PoolDetail,
  Position,
  PositionDetail,
  TalentAssessment,
  TalentPool,
  TalentProfile,
  TalentSession,
  TalentSettings,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const T = '/api/v1/talent';

export const talentKeys = {
  settings: ['tenant', 'talent', 'settings'] as const,
  templates: ['tenant', 'talent', 'templates'] as const,
  sessions: ['tenant', 'talent', 'sessions'] as const,
  session: (id: string) => ['tenant', 'talent', 'session', id] as const,
  assessments: (id: string) => ['tenant', 'talent', 'session', id, 'assessments'] as const,
  positions: ['tenant', 'talent', 'positions'] as const,
  position: (id: string) => ['tenant', 'talent', 'position', id] as const,
  pools: ['tenant', 'talent', 'pools'] as const,
  pool: (id: string) => ['tenant', 'talent', 'pool', id] as const,
  myWishes: ['tenant', 'talent', 'mobility', 'mine'] as const,
  wishes: ['tenant', 'talent', 'mobility', 'all'] as const,
  feedback: (scope: string) => ['tenant', 'talent', 'feedback', scope] as const,
  feedbackOne: (id: string) => ['tenant', 'talent', 'feedback', 'one', id] as const,
  results: (id: string) => ['tenant', 'talent', 'feedback', 'results', id] as const,
  tasks: ['tenant', 'talent', 'feedback-tasks'] as const,
  profile: (id: string) => ['tenant', 'talent', 'profile', id] as const,
};

const send = <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) =>
  api<T>(path, { method, ...(body === undefined ? {} : { body }) });

export const talentApi = {
  settings: () => api<TalentSettings>(`${T}/settings`),
  saveSettings: (body: object) => send<TalentSettings>(`${T}/settings`, 'PUT', body),
  templates: (active = false) =>
    api<FeedbackTemplate[]>(`${T}/feedback-templates${query(active ? { active: 'true' } : {})}`),
  saveTemplate: (id: string | null, body: object) =>
    id
      ? send<FeedbackTemplate>(`${T}/feedback-templates/${id}`, 'PATCH', body)
      : send<FeedbackTemplate>(`${T}/feedback-templates`, 'POST', body),

  sessions: () => api<TalentSession[]>(`${T}/sessions`),
  session: (id: string) => api<TalentSession>(`${T}/sessions/${id}`),
  saveSession: (id: string | null, body: object) =>
    id
      ? send<TalentSession>(`${T}/sessions/${id}`, 'PATCH', body)
      : send<TalentSession>(`${T}/sessions`, 'POST', body),
  sessionStep: (id: string, step: 'launch' | 'calibration' | 'close') =>
    send<TalentSession>(`${T}/sessions/${id}/${step}`, 'POST'),
  assessments: (id: string) => api<TalentAssessment[]>(`${T}/sessions/${id}/assessments`),
  propose: (id: string, body: object) =>
    send<TalentAssessment>(`${T}/assessments/${id}/propose`, 'POST', body),
  calibrate: (id: string, body: object) =>
    send<TalentAssessment>(`${T}/assessments/${id}/calibrate`, 'POST', body),
  assignProposer: (id: string, proposerUserId: string | null) =>
    send<TalentAssessment>(`${T}/assessments/${id}/proposer`, 'PATCH', { proposerUserId }),

  positions: (keyOnly = false) =>
    api<Position[]>(`${T}/positions${query(keyOnly ? { keyOnly: 'true' } : {})}`),
  position: (id: string) => api<PositionDetail>(`${T}/positions/${id}`),
  savePosition: (id: string | null, body: object) =>
    id
      ? send<PositionDetail>(`${T}/positions/${id}`, 'PATCH', body)
      : send<PositionDetail>(`${T}/positions`, 'POST', body),
  addSuccessor: (id: string, body: object) =>
    send<PositionDetail>(`${T}/positions/${id}/successors`, 'POST', body),
  updateSuccessor: (id: string, successorId: string, body: object) =>
    send<PositionDetail>(`${T}/positions/${id}/successors/${successorId}`, 'PATCH', body),
  removeSuccessor: (id: string, successorId: string) =>
    send<PositionDetail>(`${T}/positions/${id}/successors/${successorId}`, 'DELETE'),

  pools: () => api<TalentPool[]>(`${T}/pools`),
  pool: (id: string) => api<PoolDetail>(`${T}/pools/${id}`),
  savePool: (id: string | null, body: object) =>
    id
      ? send<PoolDetail>(`${T}/pools/${id}`, 'PATCH', body)
      : send<PoolDetail>(`${T}/pools`, 'POST', body),
  addMember: (id: string, body: object) =>
    send<PoolDetail>(`${T}/pools/${id}/members`, 'POST', body),
  removeMember: (id: string, memberId: string) =>
    send<PoolDetail>(`${T}/pools/${id}/members/${memberId}`, 'DELETE'),

  myWishes: () => api<MobilityWish[]>(`${T}/mobility/mine`),
  wishes: () => api<MobilityWish[]>(`${T}/mobility`),
  saveWish: (id: string | null, body: object) =>
    id
      ? send<MobilityWish>(`${T}/mobility/${id}`, 'PATCH', body)
      : send<MobilityWish>(`${T}/mobility`, 'POST', body),
  withdrawWish: (id: string) => send<MobilityWish>(`${T}/mobility/${id}/withdraw`, 'POST'),
  commentWish: (id: string, comment: string) =>
    send<MobilityWish>(`${T}/mobility/${id}/comment`, 'POST', { comment }),

  feedback: (scope: 'managed' | 'mine') =>
    api<FeedbackRequest[]>(`${T}/feedback${query({ scope })}`),
  feedbackOne: (id: string) => api<FeedbackRequest>(`${T}/feedback/${id}`),
  createFeedback: (body: object) => send<FeedbackRequest>(`${T}/feedback`, 'POST', body),
  addRespondents: (id: string, respondents: object[]) =>
    send<FeedbackRequest>(`${T}/feedback/${id}/respondents`, 'POST', { respondents }),
  feedbackStep: (id: string, step: 'close' | 'cancel') =>
    send<FeedbackRequest>(`${T}/feedback/${id}/${step}`, 'POST'),
  results: (id: string) => api<FeedbackResults>(`${T}/feedback/${id}/results`),
  tasks: () => api<FeedbackTask[]>(`${T}/feedback-tasks`),
  saveAnswers: (id: string, answers: Record<string, unknown>) =>
    send<FeedbackTask>(`${T}/feedback-tasks/${id}`, 'PUT', { answers }),
  submitAnswers: (id: string, answers: Record<string, unknown>) =>
    send<FeedbackTask>(`${T}/feedback-tasks/${id}/submit`, 'POST', { answers }),
  decline: (id: string) => send<FeedbackTask>(`${T}/feedback-tasks/${id}/decline`, 'POST'),

  profile: (employeeId: string) => api<TalentProfile>(`${T}/employees/${employeeId}/profile`),
};
