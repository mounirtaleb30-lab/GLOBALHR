import type {
  Branding,
  ThemePreference,
  Assignment,
  AuditIntegrity,
  Capabilities,
  CompanySummary,
  CountryRef,
  CreateAssignment,
  CreateRole,
  InvitationInfo,
  InvitationIssued,
  InviteUser,
  Role,
  SecurityPolicy,
  SetTemporaryPassword,
  TemporaryPasswordIssued,
  TenantAuditEntry,
  TenantAuthStep,
  TenantMe,
  UserDetail,
  UserMenu,
  UserSession,
  UserSummary,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

/** Identité visuelle du client (ADR-061) ; le logo est servi à part, versionné (cache) */
export const brandingApi = {
  get: () => api<Branding>('/api/v1/branding'),
  logoUrl: (version: string) => `/api/v1/branding/logo?v=${version}`,
  setColor: (primaryColor: string | null) =>
    api<Branding>('/api/v1/branding', { method: 'PUT', body: { primaryColor } }),
  setLogo: (file: File) => api<Branding>('/api/v1/branding/logo', { method: 'PUT', file }),
  removeLogo: () => api<Branding>('/api/v1/branding/logo', { method: 'DELETE' }),
  /** Page de connexion (sans authentification) */
  public: (slug: string) =>
    api<Branding>(`/api/v1/public/tenants/${encodeURIComponent(slug)}/branding`),
  publicLogoUrl: (slug: string, version: string) =>
    `/api/v1/public/tenants/${encodeURIComponent(slug)}/logo?v=${version}`,
};

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

/** Clés TanStack Query de l'espace client (préfixe 'tenant' : vidé à la déconnexion) */
export const tenantKeys = {
  me: ['tenant', 'me'] as const,
  capabilities: ['tenant', 'capabilities'] as const,
  menu: ['tenant', 'menu'] as const,
  sessions: ['tenant', 'sessions'] as const,
  users: (params: object) => ['tenant', 'users', params] as const,
  user: (id: string) => ['tenant', 'user', id] as const,
  roles: ['tenant', 'roles'] as const,
  policy: ['tenant', 'security-policy'] as const,
  audit: (params: object) => ['tenant', 'audit', params] as const,
  companies: (params: object) => ['tenant', 'companies', params] as const,
  countries: ['tenant', 'countries'] as const,
  branding: ['tenant', 'branding'] as const,
};

type MfaBody = { challengeToken: string; code?: string; recoveryCode?: string };

export const tenantAuthApi = {
  login: (body: { tenant: string; email: string; password: string }) =>
    api<TenantAuthStep>('/api/v1/auth/login', { method: 'POST', body, noRefresh: true }),
  mfaSetup: (challengeToken: string) =>
    api<{ secret: string; otpauthUri: string }>('/api/v1/auth/mfa/setup', {
      method: 'POST',
      body: { challengeToken },
      noRefresh: true,
    }),
  mfaActivate: (challengeToken: string, code: string) =>
    api<TenantAuthStep>('/api/v1/auth/mfa/activate', {
      method: 'POST',
      body: { challengeToken, code },
      noRefresh: true,
    }),
  mfaVerify: (body: MfaBody) =>
    api<TenantAuthStep>('/api/v1/auth/mfa/verify', { method: 'POST', body, noRefresh: true }),
  /** Remplacement obligatoire du mot de passe provisoire (ADR-069) */
  changeRequiredPassword: (challengeToken: string, newPassword: string) =>
    api<TenantAuthStep>('/api/v1/auth/password/required', {
      method: 'POST',
      body: { challengeToken, newPassword },
      noRefresh: true,
    }),
  logout: () => api<void>('/api/v1/auth/logout', { method: 'POST', noRefresh: true }),
  lookupInvitation: (body: { tenant: string; token: string }) =>
    api<InvitationInfo>('/api/v1/auth/invitations/lookup', {
      method: 'POST',
      body,
      noRefresh: true,
    }),
  acceptInvitation: (body: { tenant: string; token: string; password: string }) =>
    api<{ email: string }>('/api/v1/auth/invitations/accept', {
      method: 'POST',
      body,
      noRefresh: true,
    }),
  lookupPasswordReset: (body: { tenant: string; token: string }) =>
    api<InvitationInfo>('/api/v1/auth/password-reset/lookup', {
      method: 'POST',
      body,
      noRefresh: true,
    }),
  acceptPasswordReset: (body: { tenant: string; token: string; password: string }) =>
    api<{ email: string }>('/api/v1/auth/password-reset/accept', {
      method: 'POST',
      body,
      noRefresh: true,
    }),
};

const ACCOUNT = '/api/v1/account';
export const accountApi = {
  me: () => api<TenantMe>(`${ACCOUNT}/me`),
  capabilities: () => api<Capabilities>(`${ACCOUNT}/capabilities`),
  /** Menu personnalisé filtré par le serveur (null : menu standard) */
  menu: () => api<{ menu: UserMenu }>(`${ACCOUNT}/menu`).then((r) => r.menu),
  /** Thème de l'interface enregistré dans le compte (ADR-061) */
  setTheme: (theme: ThemePreference) =>
    api<TenantMe>(`${ACCOUNT}/preferences/theme`, { method: 'PUT', body: { theme } }),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    api<void>(`${ACCOUNT}/password`, { method: 'POST', body }),
  sessions: () => api<UserSession[]>(`${ACCOUNT}/sessions`),
  revokeSession: (id: string) => api<void>(`${ACCOUNT}/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherSessions: () => api<void>(`${ACCOUNT}/sessions/revoke-others`, { method: 'POST' }),
  mfaSetup: () =>
    api<{ secret: string; otpauthUri: string }>(`${ACCOUNT}/mfa/setup`, { method: 'POST' }),
  mfaActivate: (code: string) =>
    api<{ recoveryCodes: string[] }>(`${ACCOUNT}/mfa/activate`, { method: 'POST', body: { code } }),
};

const IAM = '/api/v1/iam';
export const iamApi = {
  users: (p: { q?: string; status?: string; cursor?: string; limit?: number }) =>
    api<Page<UserSummary>>(`${IAM}/users${query({ limit: 25, ...p })}`),
  user: (id: string) => api<UserDetail>(`${IAM}/users/${id}`),
  invite: (body: InviteUser) => api<InvitationIssued>(`${IAM}/users`, { method: 'POST', body }),
  updateUser: (
    id: string,
    body: {
      displayName?: string;
      locale?: string | null;
      customAttributes?: Record<string, unknown>;
    },
  ) => api<UserDetail>(`${IAM}/users/${id}`, { method: 'PATCH', body }),
  reinvite: (id: string) =>
    api<InvitationIssued>(`${IAM}/users/${id}/invitation`, { method: 'POST' }),
  revokeInvitation: (id: string) =>
    api<void>(`${IAM}/users/${id}/invitation`, { method: 'DELETE' }),
  deactivate: (id: string) => api<UserDetail>(`${IAM}/users/${id}/deactivate`, { method: 'POST' }),
  reactivate: (id: string) => api<UserDetail>(`${IAM}/users/${id}/reactivate`, { method: 'POST' }),
  unlock: (id: string) => api<UserDetail>(`${IAM}/users/${id}/unlock`, { method: 'POST' }),
  issuePasswordReset: (id: string) =>
    api<InvitationIssued>(`${IAM}/users/${id}/password-reset`, { method: 'POST' }),
  setTemporaryPassword: (id: string, body: SetTemporaryPassword) =>
    api<TemporaryPasswordIssued>(`${IAM}/users/${id}/temporary-password`, { method: 'POST', body }),
  resetMfa: (id: string) => api<UserDetail>(`${IAM}/users/${id}/reset-mfa`, { method: 'POST' }),
  revokeSessions: (id: string) =>
    api<{ revoked: number }>(`${IAM}/users/${id}/sessions/revoke`, { method: 'POST' }),
  assign: (userId: string, body: CreateAssignment) =>
    api<Assignment>(`${IAM}/users/${userId}/assignments`, { method: 'POST', body }),
  revokeAssignment: (userId: string, assignmentId: string) =>
    api<void>(`${IAM}/users/${userId}/assignments/${assignmentId}`, { method: 'DELETE' }),

  roles: () => api<Role[]>(`${IAM}/roles`),
  createRole: (body: CreateRole) => api<Role>(`${IAM}/roles`, { method: 'POST', body }),
  updateRole: (
    id: string,
    body: Partial<Omit<CreateRole, 'code' | 'description'>> & { description?: string | null },
  ) => api<Role>(`${IAM}/roles/${id}`, { method: 'PATCH', body }),
  deleteRole: (id: string) => api<void>(`${IAM}/roles/${id}`, { method: 'DELETE' }),

  policy: () => api<SecurityPolicy>(`${IAM}/security-policy`),
  updatePolicy: (body: Partial<SecurityPolicy>) =>
    api<SecurityPolicy>(`${IAM}/security-policy`, { method: 'PUT', body }),

  audit: (p: { action?: string; outcome?: string; from?: string; to?: string; cursor?: string }) =>
    api<Page<TenantAuditEntry>>(`/api/v1/audit/logs${query({ limit: 25, ...p })}`),
  companies: (p: { cursor?: string; limit?: number }) =>
    api<Page<CompanySummary>>(`/api/v1/organization/companies${query({ limit: 25, ...p })}`),
  countries: () => api<CountryRef[]>('/api/v1/reference/countries'),
  verifyAudit: () => api<AuditIntegrity>('/api/v1/audit/logs/verify', { method: 'POST' }),
};
