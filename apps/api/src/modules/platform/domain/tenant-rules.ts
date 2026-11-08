/**
 * Règles métier PURES de l'administration des tenants (aucune dépendance framework/BD).
 */
export type TenantStatus = 'PROVISIONING' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
export type TenantAction = 'suspend' | 'reactivate' | 'archive';

const TRANSITIONS: Record<TenantAction, { from: TenantStatus[]; to: TenantStatus }> = {
  suspend: { from: ['ACTIVE'], to: 'SUSPENDED' },
  reactivate: { from: ['SUSPENDED'], to: 'ACTIVE' },
  archive: { from: ['ACTIVE', 'SUSPENDED'], to: 'ARCHIVED' },
};

/** État cible, ou null si la transition est interdite (ex. réactiver un tenant archivé) */
export function nextTenantStatus(current: TenantStatus, action: TenantAction): TenantStatus | null {
  const rule = TRANSITIONS[action];
  return rule.from.includes(current) ? rule.to : null;
}

export interface ModuleDefinition {
  code: string;
  dependsOn: readonly string[];
  isCore: boolean;
}

/**
 * Ensemble des modules à activer au provisioning : socle + modules demandés.
 * Renvoie les dépendances manquantes plutôt que de les activer silencieusement.
 */
export function resolveInitialModules(
  catalog: readonly ModuleDefinition[],
  requested: readonly string[],
): { modules: string[]; unknown: string[]; missingDependencies: string[] } {
  const byCode = new Map(catalog.map((m) => [m.code, m]));
  const unknown = requested.filter((code) => !byCode.has(code));
  const selected = new Set([
    ...catalog.filter((m) => m.isCore).map((m) => m.code),
    ...requested.filter((c) => byCode.has(c)),
  ]);
  const missing = new Set<string>();
  for (const code of selected) {
    for (const dep of byCode.get(code)?.dependsOn ?? []) {
      if (!selected.has(dep)) missing.add(dep);
    }
  }
  return { modules: [...selected].sort(), unknown, missingDependencies: [...missing].sort() };
}

/**
 * Vérifie qu'un module peut être activé / désactivé compte tenu des modules déjà actifs.
 * Renvoie la liste des modules bloquants (dépendances absentes ou dépendants actifs).
 */
export function moduleToggleBlockers(
  catalog: readonly ModuleDefinition[],
  enabled: ReadonlySet<string>,
  code: string,
  enable: boolean,
): {
  reason: 'unknown' | 'core' | 'missing_dependencies' | 'required_by';
  modules: string[];
} | null {
  const target = catalog.find((m) => m.code === code);
  if (!target) return { reason: 'unknown', modules: [code] };
  if (enable) {
    const missing = target.dependsOn.filter((d) => !enabled.has(d));
    return missing.length ? { reason: 'missing_dependencies', modules: [...missing] } : null;
  }
  if (target.isCore) return { reason: 'core', modules: [code] };
  const dependents = catalog
    .filter((m) => enabled.has(m.code) && m.dependsOn.includes(code))
    .map((m) => m.code);
  return dependents.length ? { reason: 'required_by', modules: dependents } : null;
}
