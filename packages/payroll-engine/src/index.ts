/**
 * @ghr/payroll-engine — moteur de paie pur (docs/03 §8.3, ADR-062).
 *
 *   const prepared = preparePayroll(definition);        // à la publication : contrôle + compilation
 *   const result = calculatePayroll(prepared, inputs);  // bulletin + explication ligne à ligne
 *
 * Aucune règle légale dans le code : les packs pays (`PAYROLL_PACKS`) sont des données.
 */
export { calculatePayroll, type CalculateOptions } from './calculate.js';
export {
  CALCULATION_ERROR_CODES,
  type CalculationErrorCode,
  DEFINITION_ISSUE_CODES,
  type DefinitionIssue,
  type DefinitionIssueCode,
  PayrollCalculationError,
  PayrollDefinitionError,
} from './errors.js';
export { checkDefinition, derivedNames, preparePayroll, type PreparedPayroll } from './prepare.js';
export * from './packs/index.js';
export * from './types.js';
