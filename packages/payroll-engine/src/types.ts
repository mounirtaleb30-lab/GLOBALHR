import type { PlainValue, TraceEntry } from '@ghr/expression-engine';

/**
 * Définition de paie = UNE version d'un jeu de règles (docs/03 §8.3, ADR-062). Données
 * pures et sérialisables : le moteur ne contient aucune règle légale, il applique celles-ci.
 *
 * Nommage : tous les codes (entrées, constantes, barèmes, rubriques) suivent `CODE_PATTERN`
 * et partagent UN espace de noms, avec les variables dérivées des rubriques
 * (`<CODE>`, `<CODE>_BASE`, `<CODE>_EMPLOYER`), les agrégats et les variables locales.
 */

/** Nature d'une rubrique : détermine son effet sur les agrégats et le net */
export const COMPONENT_KINDS = [
  /** Gain versé (salaire, primes, heures sup.) — peut être négatif (retenue pour absence) */
  'EARNING',
  /** Avantage en nature : entre dans le brut et les assiettes, n'est pas versé */
  'BENEFIT',
  /** Cotisation sociale : part salariale (retenue) et part patronale (coût employeur) */
  'CONTRIBUTION',
  /** Impôt retenu à la source */
  'TAX',
  /** Autre retenue sur le net (avance, prêt, saisie…) */
  'DEDUCTION',
  /** Calcul intermédiaire affiché pour l'explication (net imposable…) : sans effet sur le net */
  'INFO',
] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/** Agrégats calculés par le moteur, utilisables dans les expressions */
export const AGGREGATES = [
  /** Brut : gains + avantages en nature */
  'GROSS',
  /** Brut imposable : gains et avantages marqués `taxable` */
  'GROSS_TAXABLE',
  /** Brut soumis à cotisations : gains et avantages marqués `subjectToSocial` */
  'GROSS_SOCIAL',
  'EMPLOYEE_CONTRIBUTIONS',
  'EMPLOYER_CONTRIBUTIONS',
  'TAXES',
  'DEDUCTIONS',
  /** Net à payer : gains − cotisations salariales − impôts − retenues (avantages non versés) */
  'NET_PAY',
  /** Coût employeur : brut + cotisations patronales */
  'EMPLOYER_COST',
] as const;
export type AggregateName = (typeof AGGREGATES)[number];

/**
 * Variables locales d'une rubrique, dans l'ordre où elles deviennent disponibles :
 * BASE (après plafonnement) → SCALED (résultat du barème) → RATE_EMPLOYEE / RATE_EMPLOYER.
 */
export const LOCAL_VARIABLES = ['BASE', 'SCALED', 'RATE_EMPLOYEE', 'RATE_EMPLOYER'] as const;

export const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;

export type InputType = 'number' | 'boolean' | 'string' | 'date';

/** Donnée fournie par l'hôte (dossier salarié, variables du mois) */
export interface PayrollInputDef {
  code: string;
  type: InputType;
  /** Valeur si absente ; sans défaut, une entrée absente fait échouer le calcul */
  default?: string | boolean | null;
}

export interface PayrollConstantDef {
  code: string;
  /** Décimal exact, en chaîne (`"0.0448"`, `"6000"`) */
  value: string;
}

/**
 * Tranche de barème : s'applique à partir de `from` (inclus) jusqu'à la tranche suivante.
 * PROGRESSIVE : résultat = assiette × rate − deduction (barème « avec somme à déduire ») ;
 * LOOKUP : résultat = value (ex. taux d'ancienneté selon les années).
 */
export interface ScaleBracket {
  from: string;
  rate?: string;
  deduction?: string;
  value?: string;
}

export type ScaleMode = 'PROGRESSIVE' | 'LOOKUP';

export interface PayrollScaleDef {
  code: string;
  mode: ScaleMode;
  /** Tranches par borne inférieure strictement croissante */
  brackets: ScaleBracket[];
}

/**
 * Rubrique et sa règle de calcul. Toutes les expressions utilisent le langage de
 * @ghr/expression-engine. Montant salarial (`<CODE>`), première règle applicable :
 *   amount → BASE × RATE_EMPLOYEE → SCALED (barème) → 0 (cotisation patronale seule) → BASE.
 * Montant patronal (`<CODE>_EMPLOYER`, cotisations seulement) : BASE × RATE_EMPLOYER.
 * Les montants et l'assiette sont arrondis à `precision` décimales (demi supérieur).
 */
export interface PayrollComponentDef {
  code: string;
  kind: ComponentKind;
  /** Ordre d'affichage sur le bulletin (et départage stable de l'ordre de calcul) */
  order: number;
  /** Gains et avantages : entre dans le brut imposable */
  taxable?: boolean;
  /** Gains et avantages : entre dans le brut soumis à cotisations */
  subjectToSocial?: boolean;
  /**
   * Rubrique désactivée (false) : jamais calculée, ses variables valent 0 — comme une condition
   * fausse. Elle reste déclarée : les formules qui la citent restent valides. Défaut : active.
   */
  active?: boolean;
  /** Condition (booléen) ; faux = rubrique absente du bulletin, ses variables valent 0 */
  applicability?: string;
  base?: string;
  /** Plafond de l'assiette : BASE = min(base, plafond) */
  ceiling?: string;
  /** Barème appliqué ; sur `scaleInput` si fourni, sinon sur BASE */
  scale?: string;
  scaleInput?: string;
  rateEmployee?: string;
  rateEmployer?: string;
  amount?: string;
}

export interface PayrollDefinition {
  inputs: PayrollInputDef[];
  constants: PayrollConstantDef[];
  scales: PayrollScaleDef[];
  components: PayrollComponentDef[];
  /** Décimales des montants (défaut 2) */
  precision?: number;
}

/** Étapes expliquées d'une rubrique, dans l'ordre de calcul */
export type ExplanationField =
  'applicability' | 'base' | 'ceiling' | 'scaleInput' | 'rateEmployee' | 'rateEmployer' | 'amount';

export interface ExplanationStep {
  field: ExplanationField;
  expression: string;
  value: PlainValue;
  /** Valeur de chaque sous-expression (option `trace`) */
  trace?: TraceEntry[];
}

export interface ScaleExplanation {
  code: string;
  mode: ScaleMode;
  input: string;
  /** Tranche retenue (null : valeur sous la première borne, résultat 0) */
  bracket: ScaleBracket | null;
  value: string;
}

export interface PayrollLine {
  code: string;
  kind: ComponentKind;
  order: number;
  /** Assiette retenue (après plafond), arrondie ; null si la rubrique n'en a pas */
  base: string | null;
  /** Assiette avant plafonnement, si un plafond s'applique */
  baseBeforeCeiling: string | null;
  rateEmployee: string | null;
  rateEmployer: string | null;
  employeeAmount: string;
  employerAmount: string;
  explanation: { steps: ExplanationStep[]; scale?: ScaleExplanation };
}

export interface PayrollResult {
  /** Rubriques applicables, par ordre d'affichage */
  lines: PayrollLine[];
  /** Rubriques écartées par leur condition d'applicabilité */
  skipped: string[];
  /** Rubriques désactivées dans cette version des règles */
  inactive: string[];
  totals: Record<AggregateName, string>;
  /** Entrées effectivement utilisées (valeurs fournies ou par défaut) */
  inputs: Record<string, string | boolean | null>;
}
