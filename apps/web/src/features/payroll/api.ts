import type {
  FixedAmounts,
  SaveFixedAmountsInput,
  CreatePayrollRuleSetInput,
  PayrollRulesFile,
  CreatePayItemInput,
  CreatePayProfileInput,
  PayItem,
  PayItems,
  PayProfile,
  PayrollCumulative,
  PayrollPeriod,
  PayrollPeriodEmployee,
  PayrollResult,
  PayrollResultDetail,
  PayrollRun,
  PayrollContent,
  PayrollPackInfo,
  PayrollRuleSet,
  PayrollSimulationInput,
  PayrollSimulationResult,
  PayrollVersionDetail,
  MyPayslip,
  PayslipTemplate,
  PayslipTemplateSettings,
  BankAccount,
  BankAccountNumber,
  CreateBankAccountInput,
  PayrollExportCheck,
  PayrollExportDefinition,
  PayrollExportKind,
  PayrollExportLibraryItem,
  PayrollExportLog,
  PayrollExportTemplate,
} from '@ghr/contracts';
import { api, apiBlob, query } from '@/lib/api-client';

const P = '/api/v1/payroll';

export const payrollKeys = {
  packs: ['tenant', 'payroll', 'packs'] as const,
  ruleSets: ['tenant', 'payroll', 'rule-sets'] as const,
  version: (id: string) => ['tenant', 'payroll', 'version', id] as const,
  profiles: (employmentId: string) => ['tenant', 'payroll', 'profiles', employmentId] as const,
  payItems: (employmentId: string) => ['tenant', 'payroll', 'pay-items', employmentId] as const,
  cumulatives: (employmentId: string) =>
    ['tenant', 'payroll', 'cumulatives', employmentId] as const,
  periods: ['tenant', 'payroll', 'periods'] as const,
  period: (id: string) => ['tenant', 'payroll', 'period', id] as const,
  periodEmployees: (id: string) => ['tenant', 'payroll', 'period', id, 'employees'] as const,
  periodResults: (id: string) => ['tenant', 'payroll', 'period', id, 'results'] as const,
  payslipTemplates: ['tenant', 'payroll', 'payslip-templates'] as const,
  myPayslips: ['tenant', 'account', 'payslips'] as const,
  bankAccounts: (employmentId: string) =>
    ['tenant', 'payroll', 'bank-accounts', employmentId] as const,
  exportTemplates: ['tenant', 'payroll', 'export-templates'] as const,
  exportLibrary: ['tenant', 'payroll', 'export-library'] as const,
  periodExports: (id: string) => ['tenant', 'payroll', 'period', id, 'exports'] as const,
};

export const payrollApi = {
  packs: () => api<PayrollPackInfo[]>(`${P}/packs`),
  install: (packCode: string) =>
    api<PayrollVersionDetail>(`${P}/packs/install`, { method: 'POST', body: { packCode } }),
  ruleSets: () => api<PayrollRuleSet[]>(`${P}/rule-sets`),
  createRuleSet: (body: CreatePayrollRuleSetInput) =>
    api<PayrollVersionDetail>(`${P}/rule-sets`, { method: 'POST', body }),
  exportVersion: (id: string) => api<PayrollRulesFile>(`${P}/versions/${id}/export`),
  version: (id: string) => api<PayrollVersionDetail>(`${P}/versions/${id}`),
  createDraft: (
    ruleSetId: string,
    body: { fromVersionId?: string; fromPack?: true; effectiveFrom: string },
  ) => api<PayrollVersionDetail>(`${P}/rule-sets/${ruleSetId}/drafts`, { method: 'POST', body }),
  updateDraft: (
    id: string,
    body: {
      content: PayrollContent;
      effectiveFrom: string;
      notes?: string | null;
      version: number;
    },
  ) => api<PayrollVersionDetail>(`${P}/versions/${id}`, { method: 'PUT', body }),
  deleteDraft: (id: string) => api<void>(`${P}/versions/${id}`, { method: 'DELETE' }),
  publish: (id: string, version: number) =>
    api<PayrollVersionDetail>(`${P}/versions/${id}/publish`, { method: 'POST', body: { version } }),
  validate: (id: string, version: number, comment: string) =>
    api<PayrollVersionDetail>(`${P}/versions/${id}/validate`, {
      method: 'POST',
      body: { version, comment },
    }),
  simulate: (body: PayrollSimulationInput) =>
    api<PayrollSimulationResult>(`${P}/simulations`, { method: 'POST', body }),
  profiles: (employmentId: string) =>
    api<PayProfile[]>(`${P}/employments/${employmentId}/pay-profiles`),
  createProfile: (employmentId: string, body: CreatePayProfileInput) =>
    api<PayProfile>(`${P}/employments/${employmentId}/pay-profiles`, { method: 'POST', body }),
  deleteProfile: (employmentId: string, id: string) =>
    api<void>(`${P}/employments/${employmentId}/pay-profiles/${id}`, { method: 'DELETE' }),
  payItems: (employmentId: string) => api<PayItems>(`${P}/employments/${employmentId}/pay-items`),
  createPayItem: (employmentId: string, body: CreatePayItemInput) =>
    api<PayItem>(`${P}/employments/${employmentId}/pay-items`, { method: 'POST', body }),
  endPayItem: (employmentId: string, id: string, validTo: string) =>
    api<PayItem>(`${P}/employments/${employmentId}/pay-items/${id}/end`, {
      method: 'POST',
      body: { validTo },
    }),
  deletePayItem: (employmentId: string, id: string) =>
    api<void>(`${P}/employments/${employmentId}/pay-items/${id}`, { method: 'DELETE' }),
  fixedUsage: (countryCode: string) =>
    api<Record<string, number>>(`${P}/fixed-elements/usage${query({ countryCode })}`),
  fixedAmounts: (q: { companyId: string; code: string; date: string }) =>
    api<FixedAmounts>(`${P}/fixed-elements/amounts${query(q)}`),
  saveFixedAmounts: (body: SaveFixedAmountsInput) =>
    api<{ created: number; ended: number }>(`${P}/fixed-elements/amounts`, {
      method: 'POST',
      body,
    }),
  cumulatives: (employmentId: string) =>
    api<PayrollCumulative[]>(`${P}/employments/${employmentId}/cumulatives`),
  periods: () => api<PayrollPeriod[]>(`${P}/periods`),
  createPeriod: (body: { companyId: string; period: string }) =>
    api<PayrollPeriod>(`${P}/periods`, { method: 'POST', body }),
  period: (id: string) => api<PayrollPeriod>(`${P}/periods/${id}`),
  periodEmployees: (id: string) => api<PayrollPeriodEmployee[]>(`${P}/periods/${id}/employees`),
  setVariables: (id: string, employmentId: string, values: Record<string, string | null>) =>
    api<Record<string, string>>(`${P}/periods/${id}/variables`, {
      method: 'PUT',
      body: { employmentId, values },
    }),
  launch: (id: string) => api<PayrollRun>(`${P}/periods/${id}/runs`, { method: 'POST' }),
  results: (id: string) => api<PayrollResult[]>(`${P}/periods/${id}/results`),
  result: (id: string, resultId: string) =>
    api<PayrollResultDetail>(`${P}/periods/${id}/results/${resultId}`),
  close: (id: string, runId: string) =>
    api<PayrollPeriod>(`${P}/periods/${id}/close`, { method: 'POST', body: { runId } }),
  /** Bulletin PDF d'un résultat (provisoire tant que la période n'est pas clôturée) */
  payslipPdf: (id: string, resultId: string) =>
    apiBlob(`${P}/periods/${id}/results/${resultId}/payslip`),
  payslipTemplates: () => api<PayslipTemplate[]>(`${P}/payslip-templates`),
  createPayslipTemplate: (body: {
    countryCode: string;
    companyId: string | null;
    name: string;
    settings: PayslipTemplateSettings;
  }) => api<PayslipTemplate>(`${P}/payslip-templates`, { method: 'POST', body }),
  updatePayslipTemplate: (
    id: string,
    body: { name: string; settings: PayslipTemplateSettings; version: number },
  ) => api<PayslipTemplate>(`${P}/payslip-templates/${id}`, { method: 'PUT', body }),
  deletePayslipTemplate: (id: string) =>
    api<void>(`${P}/payslip-templates/${id}`, { method: 'DELETE' }),
  /** Aperçu du modèle avec des données fictives */
  previewPayslip: (body: {
    countryCode: string;
    companyId: string | null;
    settings: PayslipTemplateSettings;
  }) => apiBlob(`${P}/payslip-templates/preview`, { method: 'POST', body }),
  /** Espace du collaborateur : ses bulletins des périodes clôturées */
  myPayslips: () => api<MyPayslip[]>('/api/v1/account/payslips'),
  myPayslipPdf: (resultId: string) => apiBlob(`/api/v1/account/payslips/${resultId}/pdf`),

  // Coordonnées bancaires (demande validée par une autre personne)
  bankAccounts: (employmentId: string) =>
    api<BankAccount[]>(`${P}/employments/${employmentId}/bank-accounts`),
  requestBankAccount: (employmentId: string, body: CreateBankAccountInput) =>
    api<BankAccount>(`${P}/employments/${employmentId}/bank-accounts`, { method: 'POST', body }),
  bankAccountNumber: (employmentId: string, id: string) =>
    api<BankAccountNumber>(`${P}/employments/${employmentId}/bank-accounts/${id}/number`),
  validateBankAccount: (employmentId: string, id: string, comment?: string) =>
    api<BankAccount>(`${P}/employments/${employmentId}/bank-accounts/${id}/validate`, {
      method: 'POST',
      body: comment ? { comment } : {},
    }),
  rejectBankAccount: (employmentId: string, id: string, comment: string) =>
    api<BankAccount>(`${P}/employments/${employmentId}/bank-accounts/${id}/reject`, {
      method: 'POST',
      body: { comment },
    }),
  cancelBankAccount: (employmentId: string, id: string) =>
    api<BankAccount>(`${P}/employments/${employmentId}/bank-accounts/${id}/cancel`, {
      method: 'POST',
    }),

  // Modèles d'export
  exportTemplates: () => api<PayrollExportTemplate[]>(`${P}/export-templates`),
  exportLibrary: () => api<PayrollExportLibraryItem[]>(`${P}/export-templates/library`),
  installExport: (body: {
    libraryCode: string;
    countryCode: string;
    companyId: string | null;
    code: string;
  }) => api<PayrollExportTemplate>(`${P}/export-templates/install`, { method: 'POST', body }),
  createExportTemplate: (body: {
    countryCode: string;
    companyId: string | null;
    code: string;
    name: string;
    kind: PayrollExportKind;
    definition: PayrollExportDefinition;
  }) => api<PayrollExportTemplate>(`${P}/export-templates`, { method: 'POST', body }),
  updateExportTemplate: (
    id: string,
    body: {
      name: string;
      kind: PayrollExportKind;
      definition: PayrollExportDefinition;
      active: boolean;
      version: number;
    },
  ) => api<PayrollExportTemplate>(`${P}/export-templates/${id}`, { method: 'PUT', body }),
  deleteExportTemplate: (id: string) =>
    api<void>(`${P}/export-templates/${id}`, { method: 'DELETE' }),
  previewExport: (body: { countryCode: string; definition: PayrollExportDefinition }) =>
    api<PayrollExportPreview>(`${P}/export-templates/preview`, { method: 'POST', body }),

  // Fichiers d'une période clôturée
  periodExports: (id: string) => api<PayrollExportLog[]>(`${P}/periods/${id}/exports`),
  checkExport: (id: string, body: { templateId: string; paymentDate?: string }) =>
    api<PayrollExportCheck>(`${P}/periods/${id}/exports/check`, { method: 'POST', body }),
  generateExport: (id: string, body: { templateId: string; paymentDate?: string }) =>
    apiBlob(`${P}/periods/${id}/exports`, { method: 'POST', body }),
};

/** Aperçu d'un modèle d'export (données fictives) */
export interface PayrollExportPreview {
  fileName: string;
  rowCount: number;
  content: string;
  anomalies: PayrollExportCheck['anomalies'];
  warnings: PayrollExportCheck['warnings'];
}
