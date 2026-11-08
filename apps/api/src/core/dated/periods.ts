/**
 * Règles de la structure organisationnelle à date d'effet (ADR-052), en fonctions PURES.
 * Dates au format ISO `YYYY-MM-DD` (comparables lexicographiquement), périodes `[from, to)`,
 * `to = null` : sans fin.
 */
export interface Period {
  from: string;
  to: string | null;
}
export interface UnitVersion extends Period {
  unitId: string;
  parentId: string | null;
}

const before = (a: string | null, b: string | null) =>
  a === null ? false : b === null ? true : a < b; // null = +∞
const maxEnd = (a: string | null, b: string | null) =>
  a === null || b === null ? null : a > b ? a : b;

/** La période est-elle active à la date ? */
export const covers = (p: Period, date: string) => p.from <= date && (p.to === null || date < p.to);

/** Fusionne des périodes contiguës ou chevauchantes (triées par début) */
export function mergePeriods(periods: readonly Period[]): Period[] {
  const sorted = [...periods].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const merged: Period[] = [];
  for (const p of sorted) {
    const last = merged[merged.length - 1];
    if (last && !before(last.to, p.from)) last.to = maxEnd(last.to, p.to);
    else merged.push({ ...p });
  }
  return merged;
}

/** Les périodes couvrent-elles entièrement `[from, to)` sans interruption ? */
export function coversRange(periods: readonly Period[], range: Period): boolean {
  return mergePeriods(periods).some(
    (p) => p.from <= range.from && (p.to === null || (range.to !== null && range.to <= p.to)),
  );
}

/** Parent d'une unité à une date (undefined : unité inactive à cette date) */
export function parentAt(
  versions: readonly UnitVersion[],
  unitId: string,
  date: string,
): string | null | undefined {
  return versions.find((v) => v.unitId === unitId && covers(v, date))?.parentId;
}

/** Ancêtres d'une unité à une date, du parent direct à la racine (garde anti-boucle) */
export function ancestorsAt(
  versions: readonly UnitVersion[],
  unitId: string,
  date: string,
): string[] {
  const chain: string[] = [];
  let current = parentAt(versions, unitId, date);
  while (current && !chain.includes(current) && chain.length < 1000) {
    chain.push(current);
    current = parentAt(versions, current, date);
  }
  return chain;
}

/**
 * Rattacher `unitId` à `parentId` sur `range` créerait-il un cycle à UNE date quelconque de
 * la période ? La structure ne change qu'aux débuts de versions : on contrôle le début de
 * la période et chaque début de version compris dans la période.
 */
export function createsCycle(
  versions: readonly UnitVersion[],
  unitId: string,
  parentId: string,
  range: Period,
): boolean {
  if (parentId === unitId) return true;
  const dates = new Set([range.from]);
  for (const v of versions) {
    if (v.from > range.from && (range.to === null || v.from < range.to)) dates.add(v.from);
  }
  return [...dates].some((date) => ancestorsAt(versions, parentId, date).includes(unitId));
}

export type ChangePlan =
  /** Correction de la version qui débute à la date d'effet */
  | { kind: 'update'; versionId: string; period: Period }
  /** Version scindée : l'ancienne se termine à la date d'effet, la nouvelle prend la suite */
  | { kind: 'split'; versionId: string; period: Period };

/** Version touchée par un changement daté, et période de la nouvelle situation */
export function planChange(
  versions: readonly (Period & { id: string })[],
  effectiveDate: string,
): ChangePlan | 'BEFORE_CREATION' | 'UNIT_INACTIVE' {
  const sorted = [...versions].sort((a, b) => (a.from < b.from ? -1 : 1));
  const first = sorted[0];
  if (!first || effectiveDate < first.from) return 'BEFORE_CREATION';
  const current = sorted.find((v) => covers(v, effectiveDate));
  if (!current) return 'UNIT_INACTIVE';
  const period = { from: effectiveDate, to: current.to };
  return current.from === effectiveDate
    ? { kind: 'update', versionId: current.id, period }
    : { kind: 'split', versionId: current.id, period };
}

export type ClosePlan =
  | { kind: 'truncate'; versionId: string }
  /** La version débutait à la date de fermeture : elle disparaît (la précédente s'y arrête) */
  | { kind: 'delete'; versionId: string };

/** Fermeture à une date : uniquement s'il n'y a rien de planifié après */
export function planClose(
  versions: readonly (Period & { id: string })[],
  date: string,
): ClosePlan | 'BEFORE_CREATION' | 'UNIT_INACTIVE' | 'PLANNED_CHANGES' {
  const sorted = [...versions].sort((a, b) => (a.from < b.from ? -1 : 1));
  const first = sorted[0];
  if (!first || date <= first.from) return 'BEFORE_CREATION';
  if (sorted.some((v) => v.from > date)) return 'PLANNED_CHANGES';
  const current = sorted.find((v) => covers(v, date));
  if (!current) return 'UNIT_INACTIVE';
  return current.from === date
    ? { kind: 'delete', versionId: current.id }
    : { kind: 'truncate', versionId: current.id };
}

/** Situation d'une unité aujourd'hui */
export function unitStatus(
  versions: readonly Period[],
  today: string,
): 'ACTIVE' | 'PLANNED' | 'CLOSED' {
  if (versions.some((v) => covers(v, today))) return 'ACTIVE';
  return versions.some((v) => v.from > today) ? 'PLANNED' : 'CLOSED';
}
