import {
  type AnalyticsDimension,
  type AnalyticsFilters,
  UNKNOWN_GROUP,
  ageBand,
  monthEnd,
  seniorityBand,
} from '@ghr/contracts';

/**
 * Moteur du tableau de bord (ADR-077) — fonctions PURES, sans accès aux données.
 *
 * Chaque indicateur est une liste de FAITS : une contribution `v` (numérateur) et `d`
 * (dénominateur) d'un sujet (emploi, demande, poste) à une date. Les attributs du sujet
 * (société, unité, contrat, genre, tranches) sont lus À CETTE DATE : un collaborateur muté en
 * cours d'année compte dans son unité de l'époque. La structure des unités (sous-unités) est
 * celle en vigueur aujourd'hui.
 */

// ---------------------------------------------------------------------------
// Cadre d'un emploi (historique des affectations, contrats, données personnelles)
// ---------------------------------------------------------------------------
export interface Interval {
  from: string;
  /** Exclusive ; null : en cours */
  to: string | null;
}
export interface AssignmentSlice extends Interval {
  orgUnitId: string | null;
  establishmentId: string | null;
  jobId: string | null;
  fte: number;
}
export interface ContractSlice extends Interval {
  contractTypeId: string;
}
export interface PersonalSlice extends Interval {
  gender: string | null;
  birthDate: string | null;
}
export interface EmploymentFrame {
  id: string;
  employeeId: string;
  employeeNumber: string;
  name: string;
  companyId: string;
  countryCode: string;
  hireDate: string;
  /** Premier jour hors effectif */
  terminationDate: string | null;
  seniorityDate: string;
  assignments: AssignmentSlice[];
  contracts: ContractSlice[];
  /** Null : données C2 non accessibles à l'utilisateur */
  personal: PersonalSlice[] | null;
}

export type Attributes = Record<AnalyticsDimension, string | null>;

const within = (slice: Interval, day: string) =>
  slice.from <= day && (slice.to === null || slice.to > day);
const sliceAt = <T extends Interval>(slices: readonly T[], day: string): T | undefined => {
  // Dernière tranche commencée (les tranches sont triées) : tolère les trous de saisie
  let found: T | undefined;
  for (const s of slices) if (within(s, day)) found = s;
  return found;
};

export const isActive = (e: EmploymentFrame, day: string) =>
  e.hireDate <= day && (e.terminationDate === null || e.terminationDate > day);

/** Dernier jour d'effectif (veille de la sortie) */
export const lastDay = (e: EmploymentFrame): string | null =>
  e.terminationDate ? addDays(e.terminationDate, -1) : null;

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function attributesAt(e: EmploymentFrame, day: string): Partial<Attributes> {
  const a = sliceAt(e.assignments, day) ?? e.assignments[e.assignments.length - 1];
  const c = sliceAt(e.contracts, day);
  const p = e.personal
    ? (sliceAt(e.personal, day) ?? e.personal[e.personal.length - 1])
    : undefined;
  return {
    COMPANY: e.companyId,
    COUNTRY: e.countryCode,
    ESTABLISHMENT: a?.establishmentId ?? null,
    ORG_UNIT: a?.orgUnitId ?? null,
    JOB: a?.jobId ?? null,
    CONTRACT_TYPE: c?.contractTypeId ?? null,
    GENDER: p?.gender ?? null,
    AGE_BAND: p?.birthDate ? ageBand(p.birthDate, day) : null,
    SENIORITY_BAND: seniorityBand(e.seniorityDate, day),
  };
}

export const fteAt = (e: EmploymentFrame, day: string) => sliceAt(e.assignments, day)?.fte ?? 1;
export const birthDateAt = (e: EmploymentFrame, day: string) =>
  e.personal ? (sliceAt(e.personal, day) ?? e.personal[e.personal.length - 1])?.birthDate : null;
export const genderAt = (e: EmploymentFrame, day: string) =>
  e.personal
    ? ((sliceAt(e.personal, day) ?? e.personal[e.personal.length - 1])?.gender ?? null)
    : null;

// ---------------------------------------------------------------------------
// Structure : sous-unités et regroupement
// ---------------------------------------------------------------------------
/** Ancêtres de chaque unité (profondeur 0 = l'unité elle-même) */
export type Ancestry = ReadonlyMap<string, ReadonlyMap<string, number>>;

export function buildAncestry(
  rows: readonly { ancestorId: string; descendantId: string; depth: number }[],
): Ancestry {
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    let m = out.get(r.descendantId);
    if (!m) out.set(r.descendantId, (m = new Map()));
    m.set(r.ancestorId, r.depth);
  }
  return out;
}

/**
 * Groupe « unité » : sous les unités filtrées s'il n'y en a qu'une (ses unités filles, ou
 * elle-même pour son personnel direct), sinon l'unité racine.
 */
export function orgGroup(ancestry: Ancestry, unitId: string | null, root: string | null) {
  if (!unitId) return null;
  const anc = ancestry.get(unitId);
  if (!anc) return unitId;
  if (root) {
    const depth = anc.get(root);
    if (depth === undefined) return null;
    if (depth === 0) return root;
    for (const [id, d] of anc) if (d === depth - 1) return id;
    return root;
  }
  let top = unitId;
  let max = -1;
  for (const [id, d] of anc)
    if (d > max) {
      max = d;
      top = id;
    }
  return top;
}

// ---------------------------------------------------------------------------
// Filtres
// ---------------------------------------------------------------------------
const FILTER_KEYS: [keyof AnalyticsFilters, AnalyticsDimension][] = [
  ['companyIds', 'COMPANY'],
  ['countryCodes', 'COUNTRY'],
  ['establishmentIds', 'ESTABLISHMENT'],
  ['orgUnitIds', 'ORG_UNIT'],
  ['jobIds', 'JOB'],
  ['contractTypeIds', 'CONTRACT_TYPE'],
  ['genders', 'GENDER'],
  ['ageBands', 'AGE_BAND'],
  ['seniorityBands', 'SENIORITY_BAND'],
];

/** Dimensions filtrées (non vides) */
export const activeFilters = (filters: AnalyticsFilters): AnalyticsDimension[] =>
  FILTER_KEYS.filter(([k]) => (filters[k] as readonly string[]).length > 0).map(([, d]) => d);

/** Prédicat de filtre ; les dimensions hors `applicable` sont ignorées (signalées à part) */
export function filterPredicate(
  filters: AnalyticsFilters,
  ancestry: Ancestry,
  applicable: readonly AnalyticsDimension[],
): (attrs: Partial<Attributes>) => boolean {
  const checks: ((a: Partial<Attributes>) => boolean)[] = [];
  for (const [key, dim] of FILTER_KEYS) {
    const values = filters[key] as readonly string[];
    if (!values.length || !applicable.includes(dim)) continue;
    if (dim === 'ORG_UNIT') {
      checks.push((a) => {
        const anc = a.ORG_UNIT ? ancestry.get(a.ORG_UNIT) : undefined;
        if (!a.ORG_UNIT) return false;
        return anc ? values.some((v) => anc.has(v)) : values.includes(a.ORG_UNIT);
      });
    } else {
      const set = new Set(values);
      checks.push((a) => {
        const value = a[dim];
        return value !== null && value !== undefined && set.has(value);
      });
    }
  }
  return (a) => checks.every((c) => c(a));
}

// ---------------------------------------------------------------------------
// Faits et agrégation
// ---------------------------------------------------------------------------
export interface Fact {
  /** Sujet : emploi, demande, candidature, poste */
  key: string;
  month: string;
  attrs: Partial<Attributes>;
  v: number;
  d: number;
  currency?: string | null;
}

/**
 * Combinaison d'une période :
 * - SUM : somme (ratio : Σv / Σd) ;
 * - END : faits du dernier mois seulement (stock en fin de période) ;
 * - AVG_DEN : Σv / moyenne mensuelle de Σd (ex. sorties / effectif moyen) ;
 * - DISTINCT_END : sujets distincts ayant v > 0 / Σd du dernier mois (ex. formés / effectif).
 */
export type Combine = 'SUM' | 'END' | 'AVG_DEN' | 'DISTINCT_END' | 'PER_SUBJECT';
export interface Spec {
  combine: Combine;
  ratio: boolean;
  scale: number;
}

export interface Cell {
  value: number | null;
  /** Sujets distincts contributeurs */
  count: number;
  currency: string | null;
  multiCurrency: boolean;
}

interface Acc {
  v: number;
  d: number;
  keys: Set<string>;
  hits: Set<string>;
  currencies: Set<string>;
}
const emptyAcc = (): Acc => ({
  v: 0,
  d: 0,
  keys: new Set(),
  hits: new Set(),
  currencies: new Set(),
});

export function selectFacts(facts: readonly Fact[], spec: Spec, months: readonly string[]) {
  const set = new Set(months);
  const end = months[months.length - 1];
  return spec.combine === 'END'
    ? facts.filter((f) => f.month === end)
    : facts.filter((f) => set.has(f.month));
}

/**
 * Valeur de la période (et par groupe si `groupOf` est fourni). Les montants de devises
 * différentes ne s'additionnent pas : la valeur est alors nulle (« plusieurs devises »).
 */
export function combine(
  facts: readonly Fact[],
  spec: Spec,
  months: readonly string[],
  predicate: (a: Partial<Attributes>) => boolean,
  groupOf?: (a: Partial<Attributes>) => string | null,
): { total: Cell; groups: Map<string, Cell> } {
  const end = months[months.length - 1];
  const inRange = new Set(months);
  const total = emptyAcc();
  const groups = new Map<string, Acc>();
  const add = (acc: Acc, f: Fact) => {
    const counted = spec.combine === 'END' || spec.combine === 'SUM' || f.v !== 0;
    // PER_SUBJECT : sujets ayant une contribution non nulle (ex. collaborateurs avec heures sup)
    if (spec.combine === 'DISTINCT_END') {
      if (f.v > 0) acc.hits.add(f.key);
      if (f.month === end) acc.d += f.d;
    } else {
      acc.v += f.v;
      acc.d += f.d;
    }
    if (counted && (f.v !== 0 || f.d !== 0)) acc.keys.add(f.key);
    if (f.currency) acc.currencies.add(f.currency);
  };
  for (const f of facts) {
    if (!inRange.has(f.month)) continue;
    if (spec.combine === 'END' && f.month !== end) continue;
    if (!predicate(f.attrs)) continue;
    add(total, f);
    if (groupOf) {
      const g = groupOf(f.attrs) ?? UNKNOWN_GROUP;
      let acc = groups.get(g);
      if (!acc) groups.set(g, (acc = emptyAcc()));
      add(acc, f);
    }
  }
  const finish = (acc: Acc): Cell => {
    const multiCurrency = acc.currencies.size > 1;
    const currency = acc.currencies.size === 1 ? [...acc.currencies][0]! : null;
    let value: number | null;
    if (multiCurrency) value = null;
    else if (spec.combine === 'DISTINCT_END')
      value = acc.d ? (acc.hits.size / acc.d) * spec.scale : null;
    else if (spec.combine === 'PER_SUBJECT')
      value = acc.keys.size ? (acc.v / acc.keys.size) * spec.scale : null;
    else if (spec.combine === 'AVG_DEN') {
      const avg = acc.d / months.length;
      value = avg ? (acc.v / avg) * spec.scale : null;
    } else if (spec.ratio) value = acc.d ? (acc.v / acc.d) * spec.scale : null;
    else value = acc.v * spec.scale;
    const count = spec.combine === 'DISTINCT_END' ? acc.hits.size : acc.keys.size;
    return { value, count, currency, multiCurrency };
  };
  return {
    total: finish(total),
    groups: new Map([...groups].map(([k, acc]) => [k, finish(acc)])),
  };
}

/**
 * Détail d'un indicateur : contribution de chaque sujet (valeur propre ou rapport v/d), pour
 * les faits retenus par la période et les filtres. Les indicateurs « événements » (sorties,
 * personnes formées) ne listent que les sujets concernés.
 */
export function contributions(
  facts: readonly Fact[],
  spec: Spec,
  months: readonly string[],
  predicate: (a: Partial<Attributes>) => boolean,
): Map<string, { value: number | null; currency: string | null }> {
  const byKey = new Map<string, { v: number; d: number; currencies: Set<string> }>();
  for (const f of selectFacts(facts, spec, months)) {
    if (!predicate(f.attrs)) continue;
    const events = spec.combine === 'AVG_DEN' || spec.combine === 'DISTINCT_END';
    if (events && f.v <= 0) continue;
    if (!events && f.v === 0 && f.d === 0) continue;
    let acc = byKey.get(f.key);
    if (!acc) byKey.set(f.key, (acc = { v: 0, d: 0, currencies: new Set() }));
    acc.v += f.v;
    acc.d += f.d;
    if (f.currency) acc.currencies.add(f.currency);
  }
  const ratio = spec.ratio && spec.combine !== 'AVG_DEN' && spec.combine !== 'DISTINCT_END';
  return new Map(
    [...byKey].map(([k, a]) => [
      k,
      {
        value: ratio ? (a.d ? (a.v / a.d) * spec.scale : null) : a.v,
        currency: a.currencies.size === 1 ? [...a.currencies][0]! : null,
      },
    ]),
  );
}

// ---------------------------------------------------------------------------
// Générateurs de faits communs aux emplois
// ---------------------------------------------------------------------------
/** Date de référence d'un mois : sa fin, sans dépasser aujourd'hui */
export const referenceDay = (month: string, today: string) => {
  const end = monthEnd(month);
  return end < today ? end : today;
};

/** Stock mensuel : un fait par emploi présent à la date de référence de chaque mois */
export function stockFacts(
  frames: readonly EmploymentFrame[],
  months: readonly string[],
  today: string,
  value: (e: EmploymentFrame, day: string) => { v: number; d: number } | null,
): Fact[] {
  const out: Fact[] = [];
  for (const month of months) {
    const day = referenceDay(month, today);
    if (day < `${month}-01`) continue;
    for (const e of frames) {
      if (!isActive(e, day)) continue;
      const c = value(e, day);
      if (c) out.push({ key: e.id, month, attrs: attributesAt(e, day), ...c });
    }
  }
  return out;
}

/** Fait daté d'un emploi (attributs à la date de l'événement) */
export const eventFact = (
  e: EmploymentFrame,
  day: string,
  v: number,
  d = 0,
  currency: string | null = null,
  extra: Partial<Attributes> = {},
): Fact => ({
  key: e.id,
  month: day.slice(0, 7),
  attrs: { ...attributesAt(e, day), ...extra },
  v,
  d,
  currency,
});

/** Jours ouvrés théoriques d'un emploi par mois (horaire de l'établissement, à défaut celui par défaut) */
export function theoreticalDays(
  e: EmploymentFrame,
  month: string,
  today: string,
  scheduleOf: (establishmentId: string | null) => readonly number[],
): number {
  let total = 0;
  const end = referenceDay(month, today);
  for (let day = `${month}-01`; day <= end; day = addDays(day, 1)) {
    if (!isActive(e, day)) continue;
    const a = sliceAt(e.assignments, day);
    const halves = scheduleOf(a?.establishmentId ?? null);
    total += (halves[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0) / 2;
  }
  return total;
}
