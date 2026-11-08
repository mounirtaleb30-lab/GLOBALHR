/**
 * @ghr/expression-engine — moteur d'expressions sécurisé (docs/03 §8.1, ADR-048).
 *
 *   const rule = compile('min(BRUT, PLAFOND) * TAUX', schema, { expect: 'number' });
 *   evaluate(rule, schema, { BRUT: '12000', PLAFOND: '6000', TAUX: '0.0448' }, { trace: true });
 */
export { compile, type CompileOptions, type CompiledExpression } from './compile.js';
export { evaluate, evaluateCondition, render, type EvaluateOptions } from './evaluate.js';
export { ExpressionError, ExpressionErrorCode } from './errors.js';
export { FUNCTIONS, FUNCTION_NAMES, type FunctionSpec } from './functions.js';
export { toPlain } from './runtime.js';
export {
  DEFAULT_LIMITS,
  type EngineLimits,
  type EvaluationResult,
  type ExprType,
  type ExprValue,
  type PlainValue,
  type TraceEntry,
  type VariableSchema,
} from './types.js';
