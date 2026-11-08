import { ENFORCED_SCOPE_TYPES, isScopedPermission, type ScopeType } from '@ghr/contracts';

/**
 * Autorisation RBAC + ABAC — partie PURE (docs/05-roles-permissions.md §1).
 * Droits effectifs = union des couples (permission, périmètre) de toutes les attributions
 * de rôle valides à la date du jour.
 */
export interface EffectiveScope {
  type: ScopeType;
  refId: string | null;
  refCode: string | null;
  /** Société de l'établissement ou de l'unité référencé (résolue au chargement) */
  companyId?: string | null;
}

export interface AssignmentGrant {
  permissions: string[];
  scopes: EffectiveScope[];
}

export class CapabilitySet {
  constructor(private readonly grants: ReadonlyMap<string, readonly EffectiveScope[]>) {}

  static empty(): CapabilitySet {
    return new CapabilitySet(new Map());
  }

  has(permission: string): boolean {
    return this.grants.has(permission);
  }

  scopesFor(permission: string): readonly EffectiveScope[] {
    return this.grants.get(permission) ?? [];
  }

  get permissions(): string[] {
    return [...this.grants.keys()].sort();
  }

  toJSON(): { permissions: string[]; scopes: Record<string, EffectiveScope[]> } {
    return {
      permissions: this.permissions,
      scopes: Object.fromEntries(this.permissions.map((p) => [p, [...this.scopesFor(p)]])),
    };
  }
}

const scopeKey = (s: EffectiveScope) => `${s.type}|${s.refId ?? ''}|${s.refCode ?? ''}`;

/**
 * Une permission non filtrée par périmètre (administration, audit) n'est accordée que par
 * une attribution portant un périmètre TENANT : un rôle d'administration limité à une
 * société ne doit pas donner la main sur tout le tenant (échec fermé).
 */
export function buildCapabilities(assignments: readonly AssignmentGrant[]): CapabilitySet {
  const grants = new Map<string, Map<string, EffectiveScope>>();
  for (const assignment of assignments) {
    const tenantWide = assignment.scopes.some((s) => s.type === 'TENANT');
    for (const permission of assignment.permissions) {
      if (!tenantWide && !isScopedPermission(permission)) continue;
      const scopes = grants.get(permission) ?? new Map<string, EffectiveScope>();
      for (const scope of assignment.scopes) scopes.set(scopeKey(scope), scope);
      grants.set(permission, scopes);
    }
  }
  return new CapabilitySet(new Map([...grants].map(([p, scopes]) => [p, [...scopes.values()]])));
}

/** Filtre de données sur les sociétés pour un ensemble de périmètres */
export type CompanyFilter =
  | { kind: 'all' }
  | { kind: 'some'; countryCodes: string[]; companyIds: string[] }
  | { kind: 'none' };

/**
 * Traduit les périmètres en filtre de SOCIÉTÉS (lecture de l'organisation) : un
 * établissement ou une unité vaut pour sa société ; les périmètres « équipe », « soi-même »
 * et les populations n'accordent RIEN ici : échec fermé.
 */
export function companyFilter(scopes: readonly EffectiveScope[]): CompanyFilter {
  const enforced = scopes.filter((s) => ENFORCED_SCOPE_TYPES.includes(s.type));
  if (enforced.some((s) => s.type === 'TENANT')) return { kind: 'all' };
  const countryCodes = [
    ...new Set(enforced.filter((s) => s.type === 'COUNTRY' && s.refCode).map((s) => s.refCode!)),
  ];
  const companyIds = [
    ...new Set([
      ...enforced.filter((s) => s.type === 'COMPANY' && s.refId).map((s) => s.refId!),
      ...enforced
        .filter((s) => (s.type === 'ESTABLISHMENT' || s.type === 'ORG_UNIT_TREE') && s.companyId)
        .map((s) => s.companyId!),
    ]),
  ];
  return countryCodes.length || companyIds.length
    ? { kind: 'some', countryCodes, companyIds }
    : { kind: 'none' };
}
