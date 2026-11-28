import type {
  Branding,
  PlatformMailServer,
  ThemePreference,
  AuditEntry,
  AuthStepResponse,
  Client,
  CreateClient,
  CreateLicense,
  Dashboard,
  InvitationIssued,
  InviteAdmin,
  License,
  MfaSetupResponse,
  PlatformMe,
  PlatformSetting,
  ProvisionResult,
  ProvisionTenant,
  ReferenceData,
  Tenant,
  TenantAdmin,
  TenantModule,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const P = '/api/v1/platform';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

/** Clés TanStack Query : une hiérarchie par ressource (invalidation ciblée) */
export const platformKeys = {
  me: ['platform', 'me'] as const,
  dashboard: ['platform', 'dashboard'] as const,
  referenceData: ['platform', 'reference-data'] as const,
  modules: ['platform', 'modules'] as const,
  clients: (params: object) => ['platform', 'clients', params] as const,
  client: (id: string) => ['platform', 'client', id] as const,
  tenants: (params: object) => ['platform', 'tenants', params] as const,
  tenant: (id: string) => ['platform', 'tenant', id] as const,
  tenantModules: (id: string) => ['platform', 'tenant', id, 'modules'] as const,
  tenantLicenses: (id: string) => ['platform', 'tenant', id, 'licenses'] as const,
  tenantAdmins: (id: string) => ['platform', 'tenant', id, 'admins'] as const,
  tenantBranding: (id: string) => ['platform', 'tenant', id, 'branding'] as const,
  tenantMailServer: (id: string) => ['platform', 'tenant', id, 'mail-server'] as const,
  settings: ['platform', 'settings'] as const,
  audit: (params: object) => ['platform', 'audit', params] as const,
};

export const authApi = {
  login: (body: { email: string; password: string }) =>
    api<AuthStepResponse>(`${P}/auth/login`, { method: 'POST', body, noRefresh: true }),
  mfaSetup: (challengeToken: string) =>
    api<MfaSetupResponse>(`${P}/auth/mfa/setup`, {
      method: 'POST',
      body: { challengeToken },
      noRefresh: true,
    }),
  mfaActivate: (challengeToken: string, code: string) =>
    api<AuthStepResponse>(`${P}/auth/mfa/activate`, {
      method: 'POST',
      body: { challengeToken, code },
      noRefresh: true,
    }),
  mfaVerify: (body: { challengeToken: string; code?: string; recoveryCode?: string }) =>
    api<AuthStepResponse>(`${P}/auth/mfa/verify`, { method: 'POST', body, noRefresh: true }),
  changePassword: (challengeToken: string, newPassword: string) =>
    api<AuthStepResponse>(`${P}/auth/password`, {
      method: 'POST',
      body: { challengeToken, newPassword },
      noRefresh: true,
    }),
  logout: () => api<void>(`${P}/auth/logout`, { method: 'POST', noRefresh: true }),
  me: () => api<PlatformMe>(`${P}/auth/me`),
  /** Thème de l'interface enregistré dans le compte (ADR-061) */
  setTheme: (theme: ThemePreference) =>
    api<PlatformMe>(`${P}/auth/me/theme`, { method: 'PUT', body: { theme } }),
};

/** Identité visuelle d'un client, par le SuperAdmin (ADR-061) */
export const tenantBrandingApi = (tenantId: string) => ({
  get: () => api<Branding>(`${P}/tenants/${tenantId}/branding`),
  setColor: (primaryColor: string | null) =>
    api<Branding>(`${P}/tenants/${tenantId}/branding`, { method: 'PUT', body: { primaryColor } }),
  setLogo: (file: File) =>
    api<Branding>(`${P}/tenants/${tenantId}/branding/logo`, { method: 'PUT', file }),
  removeLogo: () => api<Branding>(`${P}/tenants/${tenantId}/branding/logo`, { method: 'DELETE' }),
  logoUrl: (version: string) => `${P}/tenants/${tenantId}/branding/logo?v=${version}`,
});

/** Serveur d'envoi d'un client : état seulement (ADR-084) */
export const tenantMailServerApi = (tenantId: string) => ({
  get: () => api<PlatformMailServer>(`${P}/tenants/${tenantId}/mail-server`),
});

export interface ListParams {
  q?: string;
  status?: string;
  clientId?: string;
  cursor?: string;
  limit?: number;
}

export const platformApi = {
  dashboard: () => api<Dashboard>(`${P}/dashboard`),
  referenceData: () => api<ReferenceData>(`${P}/reference-data`),
  modules: () => api<TenantModule[]>(`${P}/modules`),

  clients: (p: ListParams) => api<Page<Client>>(`${P}/clients${query({ limit: 25, ...p })}`),
  client: (id: string) => api<Client>(`${P}/clients/${id}`),
  createClient: (body: CreateClient) => api<Client>(`${P}/clients`, { method: 'POST', body }),
  updateClient: (
    id: string,
    body: Omit<Partial<CreateClient>, 'billingEmail'> & {
      status?: 'ACTIVE' | 'INACTIVE';
      billingEmail?: string | null;
    },
  ) => api<Client>(`${P}/clients/${id}`, { method: 'PATCH', body }),

  tenants: (p: ListParams) => api<Page<Tenant>>(`${P}/tenants${query({ limit: 25, ...p })}`),
  tenant: (id: string) => api<Tenant>(`${P}/tenants/${id}`),
  provision: (body: ProvisionTenant) =>
    api<ProvisionResult>(`${P}/tenants`, { method: 'POST', body }),
  updateTenant: (id: string, body: Record<string, string>) =>
    api<Tenant>(`${P}/tenants/${id}`, { method: 'PATCH', body }),
  suspend: (id: string, reason: string) =>
    api<Tenant>(`${P}/tenants/${id}/suspend`, { method: 'POST', body: { reason } }),
  reactivate: (id: string) => api<Tenant>(`${P}/tenants/${id}/reactivate`, { method: 'POST' }),
  archive: (id: string) => api<Tenant>(`${P}/tenants/${id}/archive`, { method: 'POST' }),

  tenantModules: (id: string) => api<TenantModule[]>(`${P}/tenants/${id}/modules`),
  setModule: (id: string, code: string, enabled: boolean) =>
    api<TenantModule[]>(`${P}/tenants/${id}/modules/${code}`, { method: 'PUT', body: { enabled } }),

  tenantLicenses: (id: string) => api<License[]>(`${P}/tenants/${id}/licenses`),
  addLicense: (id: string, body: CreateLicense) =>
    api<License>(`${P}/tenants/${id}/licenses`, { method: 'POST', body }),
  updateLicense: (id: string, body: Partial<CreateLicense>) =>
    api<License>(`${P}/licenses/${id}`, { method: 'PATCH', body }),
  revokeLicense: (id: string) => api<License>(`${P}/licenses/${id}/revoke`, { method: 'POST' }),

  tenantAdmins: (id: string) => api<TenantAdmin[]>(`${P}/tenants/${id}/admins`),
  inviteAdmin: (id: string, body: InviteAdmin) =>
    api<InvitationIssued>(`${P}/tenants/${id}/admins`, { method: 'POST', body }),
  reinviteAdmin: (id: string, userId: string) =>
    api<InvitationIssued>(`${P}/tenants/${id}/admins/${userId}/invitation`, { method: 'POST' }),
  revokeAdmin: (id: string, userId: string) =>
    api<void>(`${P}/tenants/${id}/admins/${userId}/revoke`, { method: 'POST' }),

  settings: () => api<PlatformSetting[]>(`${P}/settings`),
  updateSetting: (key: string, value: unknown) =>
    api<PlatformSetting>(`${P}/settings/${key}`, { method: 'PUT', body: { value } }),

  audit: (p: {
    action?: string;
    outcome?: string;
    tenantId?: string;
    from?: string;
    to?: string;
    cursor?: string;
  }) => api<Page<AuditEntry>>(`${P}/audit-logs${query({ limit: 25, ...p })}`),
};
