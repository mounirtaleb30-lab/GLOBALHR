import type {
  PayrollComponentDef,
  PayrollConstantDef,
  PayrollDefinition,
  PayrollInputDef,
  PayrollScaleDef,
} from '../types.js';

/** Libellés traduits (le français fait foi ; repli sur `fr`) */
export type PackLabels = { fr: string; en: string; ar: string };

/**
 * Origine d'une entrée : EMPLOYEE = fournie par la plateforme depuis le dossier (code de
 * `HOST_INPUTS`) ; VARIABLE = élément variable saisi pour la période (ou la simulation) ;
 * RECURRING = élément récurrent propre au collaborateur (prime de transport…), montant
 * mensuel daté saisi sur sa fiche (0 s'il n'en a pas).
 */
export type InputSource = 'EMPLOYEE' | 'VARIABLE' | 'RECURRING';

/** Entrées que la plateforme sait fournir depuis le dossier salarié */
export const HOST_INPUTS = {
  /** Salaire de base mensuel en vigueur (rémunération au dossier) */
  BASE_SALARY: 'number',
  /** Années d'ancienneté révolues à la fin de la période (date d'ancienneté du contrat) */
  SENIORITY_YEARS: 'number',
  /** Personnes à charge (profil de paie) */
  DEPENDENTS: 'number',
  /** Taux salarial de retraite complémentaire (profil de paie ; 0 = non affilié) */
  CIMR_RATE: 'number',
  /** Jours calendaires du mois */
  PERIOD_DAYS: 'number',
  /** Jours calendaires du mois couverts par le contrat (entrée / sortie en cours de mois) */
  EMPLOYED_DAYS: 'number',
  /** Jours d'absence non payés VALIDÉS dans le module Congés (types « non payé ») */
  LEAVE_UNPAID_DAYS: 'number',
} as const;
export type HostInput = keyof typeof HOST_INPUTS;

interface Documented {
  label: PackLabels;
  /** Texte de référence (loi, article, circulaire) — à vérifier par l'expert paie */
  legalReference?: string;
}

export type PackInput = PayrollInputDef & Documented & { source: InputSource };
export type PackConstant = PayrollConstantDef & Documented;
export type PackScale = PayrollScaleDef & Documented;
export type PackComponent = PayrollComponentDef & Documented;

/**
 * Pack pays : jeu de règles livré comme DONNÉES, copié chez le client à l'installation puis
 * versionné chez lui. Toujours livré « à valider » : un expert paie doit le valider avant
 * toute paie réelle (ADR-062).
 */
export interface PayrollPack {
  code: string;
  /** Version du pack (traçabilité de l'origine d'un jeu de règles installé) */
  version: string;
  country: string;
  currency: string;
  label: PackLabels;
  effectiveFrom: string;
  /** Sources générales et limites connues */
  legalReference: string;
  precision: number;
  inputs: PackInput[];
  constants: PackConstant[];
  scales: PackScale[];
  components: PackComponent[];
}

/** Définition exécutable d'un pack (sans la documentation) */
export function packDefinition(pack: PayrollPack): PayrollDefinition {
  return {
    precision: pack.precision,
    inputs: pack.inputs.map(({ code, type, default: value }) => ({
      code,
      type,
      ...(value === undefined ? {} : { default: value }),
    })),
    constants: pack.constants.map(({ code, value }) => ({ code, value })),
    scales: pack.scales.map(({ code, mode, brackets }) => ({ code, mode, brackets })),
    components: pack.components.map(({ label: _label, legalReference: _ref, ...def }) => def),
  };
}
