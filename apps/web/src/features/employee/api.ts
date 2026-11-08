import type {
  AmendContract,
  ChangeAssignment,
  ContractType,
  CreateContract,
  CreateIdentityDocument,
  CreateMovement,
  CreateTermination,
  Deadline,
  DocumentType,
  EmployeeDetail,
  EmployeeNumberSettings,
  EmployeeSummary,
  HireEmployee,
  Job,
  TerminationReason,
  UnitMembers,
  UploadDocumentQuery,
} from '@ghr/contracts';
import { FILE_NAME_HEADER } from '@ghr/contracts';
import { api, apiBlob, query } from '@/lib/api-client';

const E = '/api/v1/employees';
const O = '/api/v1/organization';
const S = '/api/v1/employee-settings';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export const employeeKeys = {
  list: (params: object) => ['tenant', 'employees', 'list', params] as const,
  detail: (id: string) => ['tenant', 'employees', 'detail', id] as const,
  members: (unitId: string, date: string) =>
    ['tenant', 'employees', 'members', unitId, date] as const,
  numbering: (companyId: string) => ['tenant', 'employees', 'numbering', companyId] as const,
  jobs: ['tenant', 'organization', 'jobs'] as const,
  deadlines: (days: number) => ['tenant', 'employees', 'deadlines', days] as const,
  contractTypes: ['tenant', 'employees', 'contract-types'] as const,
  terminationReasons: ['tenant', 'employees', 'termination-reasons'] as const,
  documentTypes: ['tenant', 'employees', 'document-types'] as const,
  photo: (id: string, version: string) => ['tenant', 'employees', 'photo', id, version] as const,
};

export const employeeApi = {
  list: (p: {
    q?: string | undefined;
    companyId?: string | undefined;
    status?: string | undefined;
    documentNumber?: string | undefined;
    cursor?: string | undefined;
  }) => api<Page<EmployeeSummary>>(`${E}${query({ limit: 25, ...p })}`),
  detail: (id: string) => api<EmployeeDetail>(`${E}/${id}`),
  hire: (body: HireEmployee) => api<EmployeeDetail>(E, { method: 'POST', body }),
  update: (id: string, body: Record<string, unknown>) =>
    api<EmployeeDetail>(`${E}/${id}`, { method: 'PATCH', body }),
  changePersonal: (id: string, body: Record<string, unknown>) =>
    api<EmployeeDetail>(`${E}/${id}/personal-changes`, { method: 'POST', body }),
  changeAssignment: (employmentId: string, body: ChangeAssignment) =>
    api<EmployeeDetail>(`${E}/employments/${employmentId}/assignment-changes`, {
      method: 'POST',
      body,
    }),
  addDocument: (id: string, body: CreateIdentityDocument) =>
    api<EmployeeDetail>(`${E}/${id}/identity-documents`, { method: 'POST', body }),
  removeDocument: (id: string, documentId: string) =>
    api<EmployeeDetail>(`${E}/${id}/identity-documents/${documentId}`, { method: 'DELETE' }),
  revealDocument: (id: string, documentId: string) =>
    api<{ number: string }>(`${E}/${id}/identity-documents/${documentId}/reveal`, {
      method: 'POST',
    }),
  members: (unitId: string, date: string) =>
    api<UnitMembers>(`${O}/units/${unitId}/members${query({ date })}`),
  numbering: (companyId: string) =>
    api<EmployeeNumberSettings>(`${O}/companies/${companyId}/employee-numbering`),
  updateNumbering: (companyId: string, body: EmployeeNumberSettings) =>
    api<EmployeeNumberSettings>(`${O}/companies/${companyId}/employee-numbering`, {
      method: 'PUT',
      body,
    }),
  // ---- Cycle de vie (ADR-054) ------------------------------------------------
  createContract: (employmentId: string, body: CreateContract) =>
    api<EmployeeDetail>(`${E}/employments/${employmentId}/contracts`, { method: 'POST', body }),
  amendContract: (contractId: string, body: AmendContract) =>
    api<EmployeeDetail>(`${E}/contracts/${contractId}/amendments`, { method: 'POST', body }),
  renewContract: (contractId: string, body: Record<string, unknown>) =>
    api<EmployeeDetail>(`${E}/contracts/${contractId}/renewal`, { method: 'POST', body }),
  cancelContract: (contractId: string) =>
    api<EmployeeDetail>(`${E}/contracts/${contractId}/cancel`, { method: 'POST' }),
  terminate: (employmentId: string, body: CreateTermination) =>
    api<EmployeeDetail>(`${E}/employments/${employmentId}/termination`, { method: 'POST', body }),
  cancelTermination: (terminationId: string) =>
    api<EmployeeDetail>(`${E}/terminations/${terminationId}/cancel`, { method: 'POST' }),
  setOffboardingTask: (terminationId: string, code: string, done: boolean) =>
    api<EmployeeDetail>(`${E}/terminations/${terminationId}/tasks/${code}`, {
      method: 'PUT',
      body: { done },
    }),
  requestMovement: (employmentId: string, body: CreateMovement) =>
    api<EmployeeDetail>(`${E}/employments/${employmentId}/movements`, { method: 'POST', body }),
  cancelMovement: (movementId: string) =>
    api<EmployeeDetail>(`${E}/movements/${movementId}`, { method: 'DELETE' }),
  deadlines: (days: number) => api<Deadline[]>(`${E}/deadlines${query({ days })}`),
  contractTypes: () => api<ContractType[]>(`${S}/contract-types`),
  createContractType: (body: Record<string, unknown>) =>
    api<ContractType>(`${S}/contract-types`, { method: 'POST', body }),
  updateContractType: (id: string, body: Record<string, unknown>) =>
    api<ContractType>(`${S}/contract-types/${id}`, { method: 'PATCH', body }),
  terminationReasons: () => api<TerminationReason[]>(`${S}/termination-reasons`),
  createTerminationReason: (body: Record<string, unknown>) =>
    api<TerminationReason>(`${S}/termination-reasons`, { method: 'POST', body }),
  updateTerminationReason: (id: string, body: Record<string, unknown>) =>
    api<TerminationReason>(`${S}/termination-reasons/${id}`, { method: 'PATCH', body }),

  // ---- Documents et photo (ADR-055) -------------------------------------------
  documentTypes: () => api<DocumentType[]>(`${S}/document-types`),
  createDocumentType: (body: Record<string, unknown>) =>
    api<DocumentType>(`${S}/document-types`, { method: 'POST', body }),
  updateDocumentType: (id: string, body: Record<string, unknown>) =>
    api<DocumentType>(`${S}/document-types/${id}`, { method: 'PATCH', body }),
  uploadDocument: (id: string, meta: UploadDocumentQuery, file: File) =>
    api<EmployeeDetail>(
      `${E}/${id}/documents${query({ ...meta, expiresOn: meta.expiresOn ?? undefined })}`,
      {
        method: 'POST',
        file,
        headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name) },
      },
    ),
  downloadDocument: (id: string, documentId: string) =>
    apiBlob(`${E}/${id}/documents/${documentId}/content`),
  removeHrDocument: (id: string, documentId: string) =>
    api<EmployeeDetail>(`${E}/${id}/documents/${documentId}`, { method: 'DELETE' }),
  photo: (id: string) => apiBlob(`${E}/${id}/photo`),
  setPhoto: (id: string, file: File) =>
    api<EmployeeDetail>(`${E}/${id}/photo`, { method: 'PUT', file }),
  removePhoto: (id: string) => api<EmployeeDetail>(`${E}/${id}/photo`, { method: 'DELETE' }),

  jobs: () => api<Job[]>(`${O}/jobs`),
  createJob: (body: Record<string, unknown>) => api<Job>(`${O}/jobs`, { method: 'POST', body }),
  updateJob: (id: string, body: Record<string, unknown>) =>
    api<Job>(`${O}/jobs/${id}`, { method: 'PATCH', body }),
};
