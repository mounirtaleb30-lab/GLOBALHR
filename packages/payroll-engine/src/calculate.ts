import {
  type CompiledExpression,
  ExpressionError,
  type ExprValue,
  evaluate,
  toPlain,
} from '@ghr/expression-engine';
import { type Dec, D, ZERO, parseDecimal, roundTo } from './decimal.js';
import { PayrollCalculationError } from './errors.js';
import {
  AGGREGATE_MEMBERS,
  type PreparedComponent,
  type PreparedPayroll,
  type PreparedScale,
} from './prepare.js';
import type {
  AggregateName,
  ExplanationField,
  ExplanationStep,
  PayrollInputDef,
  PayrollLine,
  PayrollResult,
  ScaleExplanation,
} from './types.js';

export interface CalculateOptions {
  /** Trace détaillée de chaque sous-expression (explication « pas à pas ») */
  trace?: boolean;
}

type Scope = Record<string, unknown>;

interface ComponentOutcome {
  employee: Dec;
  employer: Dec;
}

const asDecimal = (value: ExprValue): Dec | null =>
  value === null || typeof value !== 'object' ? null : new D(value.toString());

/** Représentation canonique d'un décimal (jamais en notation exponentielle) */
const plain = (value: Dec) => value.toFixed();

/**
 * Calcule un bulletin. Déterministe : les entrées et la définition sont les SEULES sources
 * de données (pas d'horloge, pas d'accès externe). Ne devine jamais : entrée absente sans
 * défaut, résultat « absent » ou erreur d'évaluation font échouer le calcul.
 */
export function calculatePayroll(
  prepared: PreparedPayroll,
  inputs: Readonly<Record<string, unknown>>,
  options: CalculateOptions = {},
): PayrollResult {
  const precision = prepared.precision;
  const round = (value: Dec) => roundTo(value, precision);
  const scope: Scope = Object.create(null) as Scope;

  // ---- Entrées -----------------------------------------------------------------------
  const declared = new Set(prepared.inputs.map((i) => i.code));
  for (const key of Object.keys(inputs)) {
    if (!declared.has(key)) {
      throw new PayrollCalculationError('UNKNOWN_INPUT', `Unknown input ${key}`, key);
    }
  }
  const usedInputs: Record<string, string | boolean | null> = {};
  for (const input of prepared.inputs) {
    const value = readInput(input, inputs[input.code]);
    scope[input.code] = value;
    usedInputs[input.code] = value === null || typeof value !== 'object' ? value : plain(value);
  }
  for (const [code, value] of prepared.constants) scope[code] = value;

  // ---- Rubriques et agrégats, dans l'ordre topologique ----------------------------------
  const outcomes = new Map<string, ComponentOutcome>();
  const lines: PayrollLine[] = [];
  const skipped: string[] = [];
  const inactive: string[] = [];
  const totals = {} as Record<AggregateName, string>;

  for (const step of prepared.steps) {
    if (step.type === 'aggregate') {
      const value = aggregate(step.name, prepared.components, outcomes);
      scope[step.name] = value;
      totals[step.name] = value.toFixed(precision);
      continue;
    }
    const component = step.component;
    const code = component.def.code;
    const disabled = component.def.active === false;
    const line = disabled
      ? null
      : computeComponent(component, scope, round, precision, options.trace === true);
    if (line === null) {
      (disabled ? inactive : skipped).push(code);
      outcomes.set(code, { employee: ZERO, employer: ZERO });
      scope[code] = ZERO;
      scope[`${code}_BASE`] = ZERO;
      scope[`${code}_EMPLOYER`] = ZERO;
      continue;
    }
    const employee = new D(line.employeeAmount);
    const employer = new D(line.employerAmount);
    outcomes.set(code, { employee, employer });
    scope[code] = employee;
    scope[`${code}_BASE`] = line.base === null ? ZERO : new D(line.base);
    scope[`${code}_EMPLOYER`] = employer;
    lines.push(line);
  }

  lines.sort((a, b) => a.order - b.order || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { lines, skipped, inactive, totals, inputs: usedInputs };
}

function readInput(input: PayrollInputDef, raw: unknown): Dec | string | boolean | null {
  const invalid = () =>
    new PayrollCalculationError(
      'INVALID_INPUT',
      `Input ${input.code} must be a ${input.type}`,
      input.code,
    );
  let value = raw;
  if (value === undefined || value === null) {
    if (input.default === undefined) {
      throw new PayrollCalculationError(
        'MISSING_INPUT',
        `Input ${input.code} is required`,
        input.code,
      );
    }
    value = input.default;
    if (value === null) return null;
  }
  switch (input.type) {
    case 'number': {
      const parsed =
        typeof value === 'object' && value !== null && 'toFixed' in value
          ? parseDecimal(String(value))
          : parseDecimal(value);
      if (parsed === null) throw invalid();
      return parsed;
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw invalid();
      return value;
    case 'string':
      if (typeof value !== 'string') throw invalid();
      return value;
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid();
      if (Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw invalid();
      return value;
  }
}

/** Somme d'un agrégat (les rubriques écartées valent 0) */
function aggregate(
  name: AggregateName,
  components: readonly PreparedComponent[],
  outcomes: ReadonlyMap<string, ComponentOutcome>,
): Dec {
  let total = ZERO;
  for (const c of components) {
    if (!AGGREGATE_MEMBERS[name](c.def)) continue;
    const outcome = outcomes.get(c.def.code) ?? { employee: ZERO, employer: ZERO };
    switch (name) {
      case 'EMPLOYER_CONTRIBUTIONS':
        total = total.plus(outcome.employer);
        break;
      case 'NET_PAY':
        total =
          c.def.kind === 'EARNING' ? total.plus(outcome.employee) : total.minus(outcome.employee);
        break;
      case 'EMPLOYER_COST':
        total = total.plus(c.def.kind === 'CONTRIBUTION' ? outcome.employer : outcome.employee);
        break;
      default:
        total = total.plus(outcome.employee);
    }
  }
  return total;
}

/** Rubrique : null si sa condition d'applicabilité l'écarte */
function computeComponent(
  component: PreparedComponent,
  scope: Scope,
  round: (value: Dec) => Dec,
  precision: number,
  trace: boolean,
): PayrollLine | null {
  const def = component.def;
  const steps: ExplanationStep[] = [];
  const local: Scope = Object.create(scope) as Scope;

  const run = (field: ExplanationField): ExprValue => {
    const compiled = component.expressions[field] as CompiledExpression;
    const schema = component.schemas[field] ?? {};
    try {
      // Le contexte est lu par clé : le prototype (portée globale) suffit
      const result = evaluate(compiled, schema, contextOf(local, compiled), { trace });
      steps.push({
        field,
        expression: compiled.source,
        value: toPlain(result.value),
        ...(result.trace ? { trace: result.trace } : {}),
      });
      return result.value;
    } catch (error) {
      if (error instanceof ExpressionError) {
        throw new PayrollCalculationError('EVALUATION', error.message, `${def.code}.${field}`);
      }
      throw error;
    }
  };
  const number = (field: ExplanationField): Dec => {
    const value = asDecimal(run(field));
    if (value === null) {
      throw new PayrollCalculationError(
        'NULL_RESULT',
        `${def.code}.${field} produced no value`,
        `${def.code}.${field}`,
      );
    }
    return value;
  };

  if (component.expressions.applicability && run('applicability') !== true) return null;

  let base: Dec | null = null;
  let baseBeforeCeiling: Dec | null = null;
  if (component.expressions.base) {
    base = round(number('base'));
    if (component.expressions.ceiling) {
      const ceiling = number('ceiling');
      if (base.greaterThan(ceiling)) {
        baseBeforeCeiling = base;
        base = round(ceiling);
      }
    }
    local.BASE = base;
  }

  let scaleExplanation: ScaleExplanation | undefined;
  if (component.scale) {
    const input = component.expressions.scaleInput ? number('scaleInput') : (base as Dec);
    scaleExplanation = applyScale(component.scale, input, round);
    local.SCALED = new D(scaleExplanation.value);
  }

  const rateEmployee = component.expressions.rateEmployee ? number('rateEmployee') : null;
  if (rateEmployee !== null) local.RATE_EMPLOYEE = rateEmployee;
  const rateEmployer = component.expressions.rateEmployer ? number('rateEmployer') : null;
  if (rateEmployer !== null) local.RATE_EMPLOYER = rateEmployer;

  let employee: Dec;
  if (component.expressions.amount) {
    employee = round(number('amount'));
  } else {
    const [expression, value] = defaultAmount(def.kind, base, rateEmployee, scaleExplanation);
    employee = round(value);
    steps.push({ field: 'amount', expression, value: employee.toFixed(precision) });
  }
  const employer = rateEmployer !== null && base !== null ? round(base.times(rateEmployer)) : ZERO;

  return {
    code: def.code,
    kind: def.kind,
    order: def.order,
    base: base === null ? null : base.toFixed(precision),
    baseBeforeCeiling: baseBeforeCeiling === null ? null : baseBeforeCeiling.toFixed(precision),
    rateEmployee: rateEmployee === null ? null : plain(rateEmployee),
    rateEmployer: rateEmployer === null ? null : plain(rateEmployer),
    employeeAmount: employee.toFixed(precision),
    employerAmount: employer.toFixed(precision),
    explanation: { steps, ...(scaleExplanation ? { scale: scaleExplanation } : {}) },
  };
}

/** Le moteur d'expressions lit des propriétés propres : on aplatit les seules variables citées */
function contextOf(scope: Scope, compiled: CompiledExpression): Record<string, unknown> {
  const context: Record<string, unknown> = {};
  for (const name of compiled.variables) context[name] = scope[name];
  return context;
}

function defaultAmount(
  kind: PreparedComponent['def']['kind'],
  base: Dec | null,
  rateEmployee: Dec | null,
  scale: ScaleExplanation | undefined,
): [string, Dec] {
  if (rateEmployee && base) return ['BASE * RATE_EMPLOYEE', base.times(rateEmployee)];
  if (scale) return ['SCALED', new D(scale.value)];
  if (kind === 'CONTRIBUTION') return ['0', ZERO];
  return ['BASE', base ?? ZERO];
}

/** Tranche = dernière dont la borne inférieure est atteinte ; sous la première : 0 */
export function applyScale(
  scale: PreparedScale,
  input: Dec,
  round: (value: Dec) => Dec,
): ScaleExplanation {
  let bracket: PreparedScale['brackets'][number] | null = null;
  for (const candidate of scale.brackets) {
    if (input.greaterThanOrEqualTo(candidate.from)) bracket = candidate;
    else break;
  }
  let value = ZERO;
  if (bracket) {
    value =
      scale.mode === 'PROGRESSIVE'
        ? round(input.times(bracket.rate ?? ZERO).minus(bracket.deduction ?? ZERO))
        : (bracket.value ?? ZERO);
  }
  return {
    code: scale.code,
    mode: scale.mode,
    input: plain(input),
    bracket: bracket ? bracket.raw : null,
    value: plain(value),
  };
}
