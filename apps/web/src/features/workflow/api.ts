import type {
  BuilderGraph,
  CreateDelegation,
  CreateWorkflowDefinition,
  DelegationDto,
  SimulationResultDto,
  WorkflowDefinitionDetail,
  WorkflowDefinitionDto,
  WorkflowInstanceDto,
  WorkflowTaskDto,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const W = '/api/v1/workflow';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export const workflowKeys = {
  definitions: ['tenant', 'workflow', 'definitions'] as const,
  definition: (id: string) => ['tenant', 'workflow', 'definition', id] as const,
  tasks: (params: object) => ['tenant', 'workflow', 'tasks', params] as const,
  openTaskCount: ['tenant', 'workflow', 'open-count'] as const,
  instance: (id: string) => ['tenant', 'workflow', 'instance', id] as const,
  instances: (params: object) => ['tenant', 'workflow', 'instances', params] as const,
};

export const workflowApi = {
  definitions: () => api<WorkflowDefinitionDto[]>(`${W}/definitions`),
  definition: (id: string) => api<WorkflowDefinitionDetail>(`${W}/definitions/${id}`),
  create: (body: CreateWorkflowDefinition) =>
    api<WorkflowDefinitionDetail>(`${W}/definitions`, { method: 'POST', body }),
  update: (id: string, body: { labels?: Record<string, string>; isActive?: boolean }) =>
    api<WorkflowDefinitionDetail>(`${W}/definitions/${id}`, { method: 'PATCH', body }),
  saveDraft: (id: string, graph: BuilderGraph) =>
    api<WorkflowDefinitionDetail>(`${W}/definitions/${id}/draft`, {
      method: 'PUT',
      body: { graph },
    }),
  discardDraft: (id: string) =>
    api<WorkflowDefinitionDetail>(`${W}/definitions/${id}/draft`, { method: 'DELETE' }),
  publish: (id: string) =>
    api<WorkflowDefinitionDetail>(`${W}/definitions/${id}/publish`, { method: 'POST' }),
  simulate: (
    id: string,
    body: {
      context: Record<string, string | number | boolean | null>;
      decisions: Record<string, 'APPROVE' | 'REJECT'>;
    },
  ) => api<SimulationResultDto>(`${W}/definitions/${id}/simulate`, { method: 'POST', body }),

  tasks: (p: { status: 'OPEN' | 'DONE'; cursor?: string; limit?: number }) =>
    api<Page<WorkflowTaskDto>>(`${W}/tasks${query({ limit: 25, ...p })}`),
  decide: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string }) =>
    api<WorkflowTaskDto>(`${W}/tasks/${id}/decision`, { method: 'POST', body }),
  instance: (id: string) => api<WorkflowInstanceDto>(`${W}/instances/${id}`),
  instances: (p: { status?: string; cursor?: string }) =>
    api<Page<WorkflowInstanceDto>>(`${W}/instances${query({ limit: 25, ...p })}`),
};

export const delegationKeys = {
  mine: ['tenant', 'delegations', 'mine'] as const,
  all: ['tenant', 'delegations', 'all'] as const,
  candidates: (q: string) => ['tenant', 'delegations', 'candidates', q] as const,
};

export const delegationApi = {
  mine: () => api<DelegationDto[]>('/api/v1/account/delegations'),
  all: () => api<DelegationDto[]>('/api/v1/iam/delegations'),
  candidates: (q: string) =>
    api<{ id: string; displayName: string }[]>(
      `/api/v1/account/delegations/candidates${query({ q })}`,
    ),
  create: (body: CreateDelegation) =>
    api<DelegationDto>(
      body.fromUserId ? '/api/v1/iam/delegations' : '/api/v1/account/delegations',
      { method: 'POST', body },
    ),
  revoke: (id: string) =>
    api<DelegationDto>(`/api/v1/account/delegations/${id}`, { method: 'DELETE' }),
};
