import type { PermissionCode, PlatformRole } from '@ghr/contracts';
import { SetMetadata } from '@nestjs/common';

export const ACCESS_METADATA = 'ghr:access';

export type AccessRule =
  | { kind: 'public' }
  /** Espace SuperAdmin ; `roles` vide = tout compte plateforme authentifié */
  | { kind: 'platform'; roles: PlatformRole[] }
  /** Utilisateur client ; `permission` absente = tout utilisateur authentifié du tenant */
  | { kind: 'tenant'; permission: PermissionCode | null };

/**
 * Route accessible sans authentification (sondes, connexion…).
 * Toute route SANS décorateur d'accès est REFUSÉE (deny by default — docs/07 §4).
 */
export const Public = () => SetMetadata(ACCESS_METADATA, { kind: 'public' } satisfies AccessRule);

/** Route de l'espace SuperAdmin, éventuellement restreinte à certains rôles plateforme */
export const PlatformAccess = (...roles: PlatformRole[]) =>
  SetMetadata(ACCESS_METADATA, { kind: 'platform', roles } satisfies AccessRule);

/**
 * Route d'un utilisateur client. La permission est contrôlée par le garde ; le PÉRIMÈTRE
 * (ABAC) est appliqué par le service, qui filtre les données selon
 * `RequestContext.get().tenantUser.capabilities.scopesFor(permission)`.
 */
export const TenantAccess = (permission: PermissionCode | null = null) =>
  SetMetadata(ACCESS_METADATA, { kind: 'tenant', permission } satisfies AccessRule);

export const REQUIRED_MODULE_METADATA = 'ghr:required-module';

/**
 * Fonctionnalité d'un module soumis à licence : le module doit être ACTIVÉ pour le tenant
 * (platform.tenant_modules), sinon `MODULE_DISABLED` (403) — même pour un administrateur.
 */
export const RequiresModule = (moduleCode: string) =>
  SetMetadata(REQUIRED_MODULE_METADATA, moduleCode);

export const RECENT_AUTH_METADATA = 'ghr:recent-auth';

/**
 * Action CRITIQUE (ADR-047) : en plus de la règle d'accès, la session doit avoir été
 * (ré)authentifiée depuis moins de 5 minutes ; sinon `REAUTH_REQUIRED` (403), que le client
 * web traite en demandant le mot de passe (et le code TOTP) avant de rejouer l'action.
 */
export const RecentAuth = () => SetMetadata(RECENT_AUTH_METADATA, true);
