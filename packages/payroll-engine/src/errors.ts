/** Anomalies d'une définition de paie (détectées à la PUBLICATION, avant tout calcul) */
export const DEFINITION_ISSUE_CODES = [
  'INVALID_CODE',
  'DUPLICATE_CODE',
  'RESERVED_NAME',
  'INVALID_NUMBER',
  'INVALID_DEFAULT',
  'INVALID_PRECISION',
  'INVALID_SCALE',
  'UNKNOWN_SCALE',
  'EXPRESSION',
  'MISSING_BASE',
  'NO_AMOUNT',
  'NOT_ALLOWED',
  'CYCLE',
] as const;
export type DefinitionIssueCode = (typeof DEFINITION_ISSUE_CODES)[number];

export interface DefinitionIssue {
  code: DefinitionIssueCode;
  /** Élément concerné : `components.CNSS.base`, `scales.IR`, `constants.CNSS_CEILING`… */
  path: string;
  message: string;
  /** Code d'erreur du moteur d'expressions (SYNTAX, UNKNOWN_VARIABLE…) pour `EXPRESSION` */
  detail?: string;
  /** Chemin du cycle (codes), pour `CYCLE` */
  cycle?: string[];
}

export class PayrollDefinitionError extends Error {
  constructor(readonly issues: DefinitionIssue[]) {
    super(`Invalid payroll definition: ${issues.map((i) => `${i.path} ${i.code}`).join(', ')}`);
    this.name = 'PayrollDefinitionError';
  }
}

/** Erreurs de calcul (données d'entrée) : le calcul échoue, il ne devine jamais */
export const CALCULATION_ERROR_CODES = [
  'MISSING_INPUT',
  'UNKNOWN_INPUT',
  'INVALID_INPUT',
  /** Une expression a produit « absent » là où un nombre est exigé */
  'NULL_RESULT',
  /** Erreur d'évaluation (division par zéro, date invalide…) */
  'EVALUATION',
] as const;
export type CalculationErrorCode = (typeof CALCULATION_ERROR_CODES)[number];

export class PayrollCalculationError extends Error {
  constructor(
    readonly code: CalculationErrorCode,
    message: string,
    /** Entrée ou `RUBRIQUE.champ` concerné */
    readonly subject: string,
  ) {
    super(message);
    this.name = 'PayrollCalculationError';
  }
}
