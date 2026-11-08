import type { CompiledExpression, Node } from './compile.js';
import { ExpressionError, ExpressionErrorCode } from './errors.js';
import { FUNCTIONS } from './functions.js';
import { D, type Dec, coerceInput, isDecimal, toPlain } from './runtime.js';
import type { EvaluationResult, ExprValue, TraceEntry, VariableSchema } from './types.js';

/** Réécriture lisible d'un nœud (trace d'explication) */
export function render(node: Node): string {
  switch (node.kind) {
    case 'number':
      return node.raw;
    case 'string':
      return JSON.stringify(node.value);
    case 'boolean':
      return String(node.value);
    case 'null':
      return 'null';
    case 'variable':
      return node.name;
    case 'unary':
      return `${node.operator}${render(node.argument)}`;
    case 'binary':
    case 'logical':
      return `(${render(node.left)} ${node.operator} ${render(node.right)})`;
    case 'conditional':
      return `(${render(node.test)} ? ${render(node.consequent)} : ${render(node.alternate)})`;
    case 'call':
      return `${node.name}(${node.args.map(render).join(', ')})`;
  }
}

/** Valeur d'une variable pointée dans le contexte (propriétés PROPRES uniquement) */
function lookup(context: Readonly<Record<string, unknown>>, name: string): unknown {
  if (Object.hasOwn(context, name)) return context[name]; // clé plate « a.b » acceptée
  let current: unknown = context;
  for (const segment of name.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

const compare = (a: ExprValue, b: ExprValue): number => {
  if (isDecimal(a) && isDecimal(b)) return a.comparedTo(b);
  const [x, y] = [a as string, b as string];
  return x < y ? -1 : x > y ? 1 : 0;
};

const equals = (a: ExprValue, b: ExprValue): boolean => {
  if (a === null || b === null) return a === b;
  if (isDecimal(a) && isDecimal(b)) return a.equals(b);
  return a === b;
};

class Interpreter {
  private steps = 0;
  readonly trace: TraceEntry[] | undefined;
  private readonly values = new Map<string, ExprValue>();

  constructor(
    private readonly compiled: CompiledExpression,
    schema: VariableSchema,
    context: Readonly<Record<string, unknown>>,
    withTrace: boolean,
  ) {
    this.trace = withTrace ? [] : undefined;
    // Les entrées sont converties et contrôlées UNE fois, avant l'évaluation
    for (const name of compiled.variables) {
      this.values.set(name, coerceInput(name, schema[name]!, lookup(context, name)));
    }
  }

  run(node: Node): ExprValue {
    if (++this.steps > this.compiled.limits.maxSteps) {
      throw new ExpressionError(ExpressionErrorCode.LIMIT_EXCEEDED, 'Too many operations');
    }
    const value = this.evaluate(node);
    if (typeof value === 'string' && value.length > this.compiled.limits.maxStringLength) {
      throw new ExpressionError(ExpressionErrorCode.LIMIT_EXCEEDED, 'Text result is too long');
    }
    if (
      this.trace &&
      node.kind !== 'number' &&
      node.kind !== 'string' &&
      node.kind !== 'boolean' &&
      node.kind !== 'null'
    ) {
      this.trace.push({ expression: render(node), value: toPlain(value) });
    }
    return value;
  }

  private evaluate(node: Node): ExprValue {
    switch (node.kind) {
      case 'number':
        return new D(node.raw);
      case 'string':
      case 'boolean':
        return node.value;
      case 'null':
        return null;
      case 'variable':
        return this.values.get(node.name) ?? null;
      case 'unary': {
        const v = this.run(node.argument);
        if (node.operator === '!') return v === null ? null : !v;
        if (v === null) return null;
        return node.operator === '-' ? (v as Dec).negated() : (v as Dec);
      }
      case 'logical': {
        // Évaluation court-circuitée ; une valeur absente compte comme « faux »
        const left = this.run(node.left) === true;
        if (node.operator === '&&' && !left) return false;
        if (node.operator === '||' && left) return true;
        return this.run(node.right) === true;
      }
      case 'conditional':
        return this.run(node.test) === true ? this.run(node.consequent) : this.run(node.alternate);
      case 'binary': {
        const left = this.run(node.left);
        const right = this.run(node.right);
        switch (node.operator) {
          case '==':
            return equals(left, right);
          case '!=':
            return !equals(left, right);
          default:
            break;
        }
        // Opérations arithmétiques et comparaisons d'ordre : une valeur absente donne « absent »
        if (left === null || right === null) return null;
        switch (node.operator) {
          case '+':
            return (left as Dec).plus(right as Dec);
          case '-':
            return (left as Dec).minus(right as Dec);
          case '*':
            return (left as Dec).times(right as Dec);
          case '/':
          case '%':
            if ((right as Dec).isZero()) {
              throw new ExpressionError(ExpressionErrorCode.DIVISION_BY_ZERO, 'Division by zero');
            }
            return node.operator === '/'
              ? (left as Dec).dividedBy(right as Dec)
              : (left as Dec).modulo(right as Dec);
          case '<':
            return compare(left, right) < 0;
          case '<=':
            return compare(left, right) <= 0;
          case '>':
            return compare(left, right) > 0;
          case '>=':
            return compare(left, right) >= 0;
        }
        throw new ExpressionError(
          ExpressionErrorCode.UNSUPPORTED,
          `Operator not allowed: ${node.operator}`,
        );
      }
      case 'call': {
        const spec = FUNCTIONS[node.name]!;
        const args = node.args.map((a) => this.run(a));
        if (!spec.nullSafe && args.some((a) => a === null)) return null;
        return spec.impl(args);
      }
    }
  }
}

export interface EvaluateOptions {
  /** Produit la trace d'explication (chaque sous-expression et sa valeur) */
  trace?: boolean;
}

/**
 * Évalue une expression compilée. Déterministe : le contexte est la SEULE source de données.
 * Valeurs absentes : `==`/`!=` les comparent ; arithmétique, comparaisons d'ordre et fonctions
 * (hors `coalesce`) donnent « absent » ; les opérateurs logiques et `?:` les traitent comme faux.
 */
export function evaluate(
  compiled: CompiledExpression,
  schema: VariableSchema,
  context: Readonly<Record<string, unknown>>,
  options: EvaluateOptions = {},
): EvaluationResult {
  const interpreter = new Interpreter(compiled, schema, context, options.trace ?? false);
  const value = interpreter.run(compiled.root);
  return {
    value,
    type: compiled.type,
    ...(interpreter.trace ? { trace: interpreter.trace } : {}),
  };
}

/** Condition : vrai uniquement si l'expression vaut exactement « vrai » (absent = faux) */
export function evaluateCondition(
  compiled: CompiledExpression,
  schema: VariableSchema,
  context: Readonly<Record<string, unknown>>,
): boolean {
  return evaluate(compiled, schema, context).value === true;
}
