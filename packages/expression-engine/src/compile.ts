import jsep from 'jsep';
import { ExpressionError, ExpressionErrorCode } from './errors.js';
import { FUNCTIONS } from './functions.js';
import { DEFAULT_LIMITS, type EngineLimits, type ExprType, type VariableSchema } from './types.js';

/**
 * AST INTERNE : seules les constructions de la liste blanche peuvent y figurer. L'AST de
 * jsep n'est jamais interprété directement (aucun accès aux propriétés, prototypes, `this`,
 * tableaux, affectations, appels de méthodes).
 */
export type Node = (
  | { kind: 'number'; raw: string }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'variable'; name: string }
  | { kind: 'unary'; operator: '-' | '+' | '!'; argument: Node }
  | { kind: 'binary'; operator: BinaryOperator; left: Node; right: Node }
  | { kind: 'logical'; operator: '&&' | '||'; left: Node; right: Node }
  | { kind: 'conditional'; test: Node; consequent: Node; alternate: Node }
  | { kind: 'call'; name: string; args: Node[] }
) & { type: ExprType };

const ARITHMETIC = ['+', '-', '*', '/', '%'] as const;
const ORDERING = ['<', '<=', '>', '>='] as const;
const EQUALITY = ['==', '!='] as const;
type BinaryOperator =
  (typeof ARITHMETIC)[number] | (typeof ORDERING)[number] | (typeof EQUALITY)[number];

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface CompiledExpression {
  readonly source: string;
  readonly root: Node;
  /** Type statique du résultat */
  readonly type: ExprType;
  /** Variables référencées (pour l'aide à la saisie et le contrôle des dépendances) */
  readonly variables: readonly string[];
  readonly limits: EngineLimits;
}

export interface CompileOptions {
  /** Type attendu du résultat (ex. `boolean` pour une condition) */
  expect?: Exclude<ExprType, 'null'>;
  limits?: Partial<EngineLimits>;
}

const err = (code: ExpressionErrorCode, message: string, subject?: string) =>
  new ExpressionError(code, message, subject);

/** Chemin pointé d'un identifiant ou d'un accès membre NON calculé (`a.b.c`) */
function memberPath(node: jsep.Expression): string {
  if (node.type === 'Identifier') return (node as jsep.Identifier).name;
  if (node.type === 'MemberExpression') {
    const m = node as jsep.MemberExpression;
    if (m.computed || m.property.type !== 'Identifier') {
      throw err(ExpressionErrorCode.UNSUPPORTED, 'Computed member access is not allowed');
    }
    return `${memberPath(m.object)}.${(m.property as jsep.Identifier).name}`;
  }
  throw err(ExpressionErrorCode.UNSUPPORTED, `Unsupported construct: ${node.type}`);
}

function sameOrNull(a: ExprType, b: ExprType): ExprType | undefined {
  if (a === 'null') return b;
  if (b === 'null' || a === b) return a;
  return undefined;
}

class Compiler {
  private nodes = 0;
  readonly variables = new Set<string>();

  constructor(
    private readonly schema: VariableSchema,
    private readonly limits: EngineLimits,
  ) {}

  convert(node: jsep.Expression, depth: number): Node {
    if (depth > this.limits.maxDepth) {
      throw err(ExpressionErrorCode.LIMIT_EXCEEDED, 'Expression is too deeply nested');
    }
    if (++this.nodes > this.limits.maxNodes) {
      throw err(ExpressionErrorCode.LIMIT_EXCEEDED, 'Expression is too large');
    }
    switch (node.type) {
      case 'Literal': {
        const lit = node as jsep.Literal;
        if (typeof lit.value === 'number') return { kind: 'number', raw: lit.raw, type: 'number' };
        if (typeof lit.value === 'string')
          return { kind: 'string', value: lit.value, type: 'string' };
        if (typeof lit.value === 'boolean')
          return { kind: 'boolean', value: lit.value, type: 'boolean' };
        if (lit.value === null) return { kind: 'null', type: 'null' };
        throw err(ExpressionErrorCode.UNSUPPORTED, 'Unsupported literal');
      }
      case 'Identifier':
      case 'MemberExpression':
        return this.variable(memberPath(node));
      case 'UnaryExpression': {
        const u = node as jsep.UnaryExpression;
        const argument = this.convert(u.argument, depth + 1);
        if (u.operator === '!')
          return this.expect(
            { kind: 'unary', operator: '!', argument, type: 'boolean' },
            argument,
            'boolean',
          );
        if (u.operator === '-' || u.operator === '+') {
          return this.expect(
            { kind: 'unary', operator: u.operator, argument, type: 'number' },
            argument,
            'number',
          );
        }
        throw err(
          ExpressionErrorCode.UNSUPPORTED,
          `Operator not allowed: ${u.operator}`,
          u.operator,
        );
      }
      case 'BinaryExpression':
        return this.binary(node as jsep.BinaryExpression, depth);
      case 'ConditionalExpression': {
        const c = node as jsep.ConditionalExpression;
        const test = this.convert(c.test, depth + 1);
        const consequent = this.convert(c.consequent, depth + 1);
        const alternate = this.convert(c.alternate, depth + 1);
        if (sameOrNull(test.type, 'boolean') === undefined) {
          throw err(ExpressionErrorCode.TYPE_MISMATCH, 'The condition of ?: must be a boolean');
        }
        const type = sameOrNull(consequent.type, alternate.type);
        if (!type)
          throw err(
            ExpressionErrorCode.TYPE_MISMATCH,
            'Both branches of ?: must have the same type',
          );
        return { kind: 'conditional', test, consequent, alternate, type };
      }
      case 'CallExpression':
        return this.call(node as jsep.CallExpression, depth);
      default:
        throw err(
          ExpressionErrorCode.UNSUPPORTED,
          `Unsupported construct: ${node.type}`,
          node.type,
        );
    }
  }

  private variable(name: string): Node {
    if (name.split('.').some((s) => FORBIDDEN_SEGMENTS.has(s) || !SEGMENT.test(s))) {
      throw err(ExpressionErrorCode.UNSUPPORTED, `Forbidden name: ${name}`, name);
    }
    const type = Object.hasOwn(this.schema, name) ? this.schema[name] : undefined;
    if (!type) throw err(ExpressionErrorCode.UNKNOWN_VARIABLE, `Unknown variable: ${name}`, name);
    this.variables.add(name);
    return { kind: 'variable', name, type };
  }

  private expect(node: Node, operand: Node, type: ExprType): Node {
    if (sameOrNull(operand.type, type) === undefined) {
      throw err(ExpressionErrorCode.TYPE_MISMATCH, `Expected ${type}, got ${operand.type}`);
    }
    return node;
  }

  private binary(b: jsep.BinaryExpression, depth: number): Node {
    const op = b.operator;
    const left = this.convert(b.left, depth + 1);
    const right = this.convert(b.right, depth + 1);
    if (op === '&&' || op === '||') {
      for (const side of [left, right]) this.expect(side, side, 'boolean');
      return { kind: 'logical', operator: op, left, right, type: 'boolean' };
    }
    if ((ARITHMETIC as readonly string[]).includes(op)) {
      for (const side of [left, right]) this.expect(side, side, 'number');
      return { kind: 'binary', operator: op as BinaryOperator, left, right, type: 'number' };
    }
    if ((ORDERING as readonly string[]).includes(op)) {
      const t = sameOrNull(left.type, right.type);
      if (!t || t === 'boolean') {
        throw err(
          ExpressionErrorCode.TYPE_MISMATCH,
          `Cannot compare ${left.type} and ${right.type}`,
          op,
        );
      }
      return { kind: 'binary', operator: op as BinaryOperator, left, right, type: 'boolean' };
    }
    if ((EQUALITY as readonly string[]).includes(op)) {
      if (!sameOrNull(left.type, right.type) && !(left.type === 'null' && right.type === 'null')) {
        throw err(
          ExpressionErrorCode.TYPE_MISMATCH,
          `Cannot compare ${left.type} and ${right.type}`,
          op,
        );
      }
      return { kind: 'binary', operator: op as BinaryOperator, left, right, type: 'boolean' };
    }
    throw err(ExpressionErrorCode.UNSUPPORTED, `Operator not allowed: ${op}`, op);
  }

  private call(c: jsep.CallExpression, depth: number): Node {
    if (c.callee.type !== 'Identifier') {
      throw err(ExpressionErrorCode.UNSUPPORTED, 'Only built-in functions can be called');
    }
    const name = (c.callee as jsep.Identifier).name;
    const spec = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!spec) throw err(ExpressionErrorCode.UNKNOWN_FUNCTION, `Unknown function: ${name}`, name);
    const args = c.arguments.map((a) => this.convert(a, depth + 1));
    const count = spec.params.length;
    const required = count - (spec.optional ?? 0);
    if (spec.variadic ? args.length < count : args.length < required || args.length > count) {
      throw err(ExpressionErrorCode.ARITY, `Wrong number of arguments for ${name}`, name);
    }
    let same: ExprType = 'null';
    args.forEach((arg, i) => {
      const param = spec.params[Math.min(i, count - 1)]!;
      if (param === 'same') {
        const unified = sameOrNull(same, arg.type);
        if (!unified)
          throw err(
            ExpressionErrorCode.TYPE_MISMATCH,
            `Arguments of ${name} must have the same type`,
            name,
          );
        same = unified;
      } else if (sameOrNull(arg.type, param) === undefined) {
        throw err(
          ExpressionErrorCode.TYPE_MISMATCH,
          `Argument ${i + 1} of ${name} must be ${param}`,
          name,
        );
      }
    });
    return { kind: 'call', name, args, type: spec.returns === 'same' ? same : spec.returns };
  }
}

/**
 * Compile une expression : analyse, contrôle de la liste blanche, limites et typage
 * statique au regard des variables déclarées. À appeler à la PUBLICATION d'une règle :
 * une expression invalide est refusée avant toute exécution.
 */
export function compile(
  source: string,
  schema: VariableSchema,
  options: CompileOptions = {},
): CompiledExpression {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  if (source.length > limits.maxLength) {
    throw err(ExpressionErrorCode.LIMIT_EXCEEDED, 'Expression is too long');
  }
  if (source.trim() === '') throw err(ExpressionErrorCode.SYNTAX, 'Expression is empty');
  let parsed: jsep.Expression;
  try {
    parsed = jsep(source);
  } catch (error) {
    throw err(ExpressionErrorCode.SYNTAX, error instanceof Error ? error.message : 'Syntax error');
  }
  const compiler = new Compiler(schema, limits);
  const root = compiler.convert(parsed, 1);
  if (options.expect && sameOrNull(root.type, options.expect) === undefined) {
    throw err(
      ExpressionErrorCode.TYPE_MISMATCH,
      `Expression must produce a ${options.expect}, not ${root.type}`,
    );
  }
  return { source, root, type: root.type, variables: [...compiler.variables].sort(), limits };
}
