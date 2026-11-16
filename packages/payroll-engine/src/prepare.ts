import {
  type CompiledExpression,
  ExpressionError,
  type VariableSchema,
  compile,
} from '@ghr/expression-engine';
import { type Dec, parseDecimal } from './decimal.js';
import { type DefinitionIssue, PayrollDefinitionError } from './errors.js';
import {
  AGGREGATES,
  type AggregateName,
  CODE_PATTERN,
  type ComponentKind,
  type ExplanationField,
  LOCAL_VARIABLES,
  type PayrollComponentDef,
  type PayrollDefinition,
  type PayrollInputDef,
  type ScaleBracket,
  type ScaleMode,
} from './types.js';

export interface PreparedBracket {
  from: Dec;
  rate: Dec | null;
  deduction: Dec | null;
  value: Dec | null;
  raw: ScaleBracket;
}

export interface PreparedScale {
  code: string;
  mode: ScaleMode;
  brackets: PreparedBracket[];
}

export interface PreparedComponent {
  def: PayrollComponentDef;
  expressions: Partial<Record<ExplanationField, CompiledExpression>>;
  /** Schéma propre à chaque champ (les variables locales disponibles diffèrent) */
  schemas: Partial<Record<ExplanationField, VariableSchema>>;
  scale: PreparedScale | null;
}

export type CalculationStep =
  { type: 'component'; component: PreparedComponent } | { type: 'aggregate'; name: AggregateName };

/** Définition contrôlée et compilée : réutilisable pour calculer autant de bulletins que voulu */
export interface PreparedPayroll {
  readonly precision: number;
  readonly inputs: readonly PayrollInputDef[];
  readonly constants: ReadonlyMap<string, Dec>;
  /** Ordre de calcul (tri topologique, départage par ordre d'affichage puis code) */
  readonly steps: readonly CalculationStep[];
  /** Rubriques par ordre d'affichage */
  readonly components: readonly PreparedComponent[];
}

const isEarning = (kind: ComponentKind) => kind === 'EARNING' || kind === 'BENEFIT';

/** Rubriques dont dépend chaque agrégat */
export const AGGREGATE_MEMBERS: Record<AggregateName, (c: PayrollComponentDef) => boolean> = {
  GROSS: (c) => isEarning(c.kind),
  GROSS_TAXABLE: (c) => isEarning(c.kind) && c.taxable === true,
  GROSS_SOCIAL: (c) => isEarning(c.kind) && c.subjectToSocial === true,
  EMPLOYEE_CONTRIBUTIONS: (c) => c.kind === 'CONTRIBUTION',
  EMPLOYER_CONTRIBUTIONS: (c) => c.kind === 'CONTRIBUTION',
  TAXES: (c) => c.kind === 'TAX',
  DEDUCTIONS: (c) => c.kind === 'DEDUCTION',
  NET_PAY: (c) => c.kind !== 'BENEFIT' && c.kind !== 'INFO',
  EMPLOYER_COST: (c) => isEarning(c.kind) || c.kind === 'CONTRIBUTION',
};

const FIELDS: readonly ExplanationField[] = [
  'applicability',
  'base',
  'ceiling',
  'scaleInput',
  'rateEmployee',
  'rateEmployer',
  'amount',
];

/** Variables dérivées d'une rubrique (toutes numériques) */
export const derivedNames = (code: string) => [code, `${code}_BASE`, `${code}_EMPLOYER`];

/**
 * Contrôle complet d'une définition, sans lever d'exception : liste des anomalies
 * (vide = publiable). Utilisé par l'interface pendant l'édition d'un brouillon.
 */
export function checkDefinition(definition: PayrollDefinition): DefinitionIssue[] {
  try {
    preparePayroll(definition);
    return [];
  } catch (error) {
    if (error instanceof PayrollDefinitionError) return error.issues;
    throw error;
  }
}

/**
 * Contrôle et compile une définition. Lève PayrollDefinitionError avec TOUTES les anomalies
 * trouvées (pas seulement la première) ; le graphe n'est analysé que si le reste est sain.
 */
export function preparePayroll(definition: PayrollDefinition): PreparedPayroll {
  const issues: DefinitionIssue[] = [];
  const issue = (i: DefinitionIssue) => issues.push(i);

  const precision = definition.precision ?? 2;
  if (!Number.isInteger(precision) || precision < 0 || precision > 6) {
    issue({ code: 'INVALID_PRECISION', path: 'precision', message: 'Precision must be 0 to 6' });
  }

  // ---- Espace de noms des variables --------------------------------------------------
  const owners = new Map<string, string>(); // nom de variable → élément qui le déclare
  for (const name of [...AGGREGATES, ...LOCAL_VARIABLES]) owners.set(name, '$reserved');
  const claim = (name: string, path: string) => {
    const owner = owners.get(name);
    if (owner === '$reserved') {
      issue({ code: 'RESERVED_NAME', path, message: `${name} is a reserved name` });
    } else if (owner !== undefined) {
      issue({ code: 'DUPLICATE_CODE', path, message: `${name} is already declared by ${owner}` });
    } else {
      owners.set(name, path);
    }
  };
  const validCode = (code: string, path: string) => {
    if (typeof code === 'string' && CODE_PATTERN.test(code)) return true;
    issue({ code: 'INVALID_CODE', path, message: `Invalid code: ${String(code)}` });
    return false;
  };

  const schema: Record<string, 'number' | 'boolean' | 'string' | 'date'> = {};

  for (const input of definition.inputs) {
    const path = `inputs.${input.code}`;
    if (!validCode(input.code, path)) continue;
    claim(input.code, path);
    schema[input.code] = input.type;
    if (input.default !== undefined && input.default !== null && !validDefault(input)) {
      issue({ code: 'INVALID_DEFAULT', path, message: `Default value is not a ${input.type}` });
    }
  }

  const constants = new Map<string, Dec>();
  for (const constant of definition.constants) {
    const path = `constants.${constant.code}`;
    if (!validCode(constant.code, path)) continue;
    claim(constant.code, path);
    schema[constant.code] = 'number';
    const value = parseDecimal(constant.value);
    if (value === null) {
      issue({ code: 'INVALID_NUMBER', path, message: 'Constant value must be a decimal number' });
    } else {
      constants.set(constant.code, value);
    }
  }

  for (const component of definition.components) {
    const path = `components.${component.code}`;
    if (!validCode(component.code, path)) continue;
    for (const name of derivedNames(component.code)) {
      claim(name, path);
      schema[name] = 'number';
    }
  }
  for (const name of AGGREGATES) schema[name] = 'number';

  // ---- Barèmes (espace de noms distinct : ils ne sont pas des variables) ---------------
  const scales = new Map<string, PreparedScale>();
  for (const scale of definition.scales) {
    const path = `scales.${scale.code}`;
    if (!validCode(scale.code, path)) continue;
    if (scales.has(scale.code)) {
      issue({ code: 'DUPLICATE_CODE', path, message: `Scale ${scale.code} is declared twice` });
      continue;
    }
    const prepared = prepareScale(scale.code, scale.mode, scale.brackets, path, issue);
    if (prepared) scales.set(scale.code, prepared);
  }

  // ---- Rubriques ---------------------------------------------------------------------
  const prepared: PreparedComponent[] = [];
  for (const def of definition.components) {
    if (!CODE_PATTERN.test(def.code)) continue;
    prepared.push(prepareComponent(def, schema, scales, definition.scales, issue));
  }

  if (issues.length > 0) throw new PayrollDefinitionError(issues);

  const components = [...prepared].sort(byDisplayOrder);
  const steps = orderSteps(components, issue);
  if (issues.length > 0) throw new PayrollDefinitionError(issues);

  return { precision, inputs: definition.inputs, constants, steps, components };
}

const byDisplayOrder = (a: PreparedComponent, b: PreparedComponent) =>
  a.def.order - b.def.order || (a.def.code < b.def.code ? -1 : a.def.code > b.def.code ? 1 : 0);

function validDefault(input: PayrollInputDef): boolean {
  const value = input.default;
  switch (input.type) {
    case 'number':
      return parseDecimal(value) !== null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  }
}

function prepareScale(
  code: string,
  mode: ScaleMode,
  brackets: readonly ScaleBracket[],
  path: string,
  issue: (i: DefinitionIssue) => void,
): PreparedScale | null {
  const invalid = (message: string) => {
    issue({ code: 'INVALID_SCALE', path, message });
    return null;
  };
  if (mode !== 'PROGRESSIVE' && mode !== 'LOOKUP') return invalid('Unknown scale mode');
  if (brackets.length === 0) return invalid('A scale needs at least one bracket');
  const out: PreparedBracket[] = [];
  for (const [index, raw] of brackets.entries()) {
    const from = parseDecimal(raw.from);
    if (from === null) return invalid(`Bracket ${index + 1}: invalid lower bound`);
    const previous = out.at(-1);
    if (previous && !from.greaterThan(previous.from)) {
      return invalid(`Bracket ${index + 1}: lower bounds must be strictly increasing`);
    }
    const optional = (value: string | undefined, name: string) => {
      if (value === undefined || value === '') return null;
      const parsed = parseDecimal(value);
      if (parsed === null) throw new Error(`Bracket ${index + 1}: invalid ${name}`);
      return parsed;
    };
    let rate: Dec | null;
    let deduction: Dec | null;
    let value: Dec | null;
    try {
      rate = optional(raw.rate, 'rate');
      deduction = optional(raw.deduction, 'deduction');
      value = optional(raw.value, 'value');
    } catch (error) {
      return invalid((error as Error).message);
    }
    if (mode === 'PROGRESSIVE' && (rate === null || value !== null)) {
      return invalid(`Bracket ${index + 1}: a progressive bracket has a rate (and no value)`);
    }
    if (mode === 'LOOKUP' && (value === null || rate !== null || deduction !== null)) {
      return invalid(`Bracket ${index + 1}: a lookup bracket has a value only`);
    }
    out.push({ from, rate, deduction, value, raw });
  }
  return { code, mode, brackets: out };
}

function prepareComponent(
  def: PayrollComponentDef,
  global: Record<string, 'number' | 'boolean' | 'string' | 'date'>,
  scales: ReadonlyMap<string, PreparedScale>,
  declaredScales: PayrollDefinition['scales'],
  issue: (i: DefinitionIssue) => void,
): PreparedComponent {
  const path = `components.${def.code}`;
  const has = (field: ExplanationField) => typeof def[field] === 'string' && def[field] !== '';
  const notAllowed = (field: string, message: string) =>
    issue({ code: 'NOT_ALLOWED', path: `${path}.${field}`, message });

  if (!isEarning(def.kind) && (def.taxable || def.subjectToSocial)) {
    notAllowed('taxable', 'Only earnings and benefits enter the taxable or social gross');
  }
  if (has('rateEmployer') && def.kind !== 'CONTRIBUTION') {
    notAllowed('rateEmployer', 'Only contributions have an employer part');
  }
  for (const field of ['ceiling', 'rateEmployee', 'rateEmployer'] as const) {
    if (has(field) && !has('base')) {
      issue({
        code: 'MISSING_BASE',
        path: `${path}.${field}`,
        message: `${field} requires a base`,
      });
    }
  }
  let scale: PreparedScale | null = null;
  if (def.scale) {
    const found = scales.get(def.scale);
    if (found) scale = found;
    else if (!declaredScales.some((s) => s.code === def.scale)) {
      issue({
        code: 'UNKNOWN_SCALE',
        path: `${path}.scale`,
        message: `Unknown scale ${def.scale}`,
      });
    }
    if (!has('scaleInput') && !has('base')) {
      issue({ code: 'MISSING_BASE', path: `${path}.scale`, message: 'A scale applies to a base' });
    }
  } else if (has('scaleInput')) {
    notAllowed('scaleInput', 'scaleInput requires a scale');
  }
  if (
    !has('amount') &&
    !has('rateEmployee') &&
    !def.scale &&
    def.kind !== 'CONTRIBUTION' &&
    !has('base')
  ) {
    issue({ code: 'NO_AMOUNT', path, message: 'Nothing defines the amount of this component' });
  }

  // Variables locales disponibles à chaque étape
  const local = (names: readonly string[]) => {
    const extra: Record<string, 'number'> = {};
    for (const name of names) extra[name] = 'number';
    return { ...global, ...extra };
  };
  const base = has('base') ? ['BASE'] : [];
  const scaled = def.scale ? ['SCALED'] : [];
  const rates = [
    ...(has('rateEmployee') ? ['RATE_EMPLOYEE'] : []),
    ...(has('rateEmployer') ? ['RATE_EMPLOYER'] : []),
  ];
  const schemas: Partial<Record<ExplanationField, VariableSchema>> = {
    applicability: global,
    base: global,
    ceiling: global,
    scaleInput: local(base),
    rateEmployee: local([...base, ...scaled]),
    rateEmployer: local([...base, ...scaled]),
    amount: local([...base, ...scaled, ...rates]),
  };

  const expressions: Partial<Record<ExplanationField, CompiledExpression>> = {};
  for (const field of FIELDS) {
    const source = def[field];
    if (typeof source !== 'string' || source === '') continue;
    try {
      expressions[field] = compile(source, schemas[field] ?? global, {
        expect: field === 'applicability' ? 'boolean' : 'number',
      });
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
      issue({
        code: 'EXPRESSION',
        path: `${path}.${field}`,
        message: error.message,
        detail: error.code,
      });
    }
  }
  return { def, expressions, schemas, scale };
}

/**
 * Tri topologique (Kahn) des rubriques et des agrégats. Une rubrique dépend des rubriques
 * et agrégats que citent ses expressions ; un agrégat, de ses rubriques membres. À égalité,
 * l'ordre d'affichage départage : le calcul est déterministe.
 */
function orderSteps(
  components: readonly PreparedComponent[],
  issue: (i: DefinitionIssue) => void,
): CalculationStep[] {
  const byName = new Map<string, string>(); // variable → nœud
  for (const c of components) {
    for (const name of derivedNames(c.def.code)) byName.set(name, `c:${c.def.code}`);
  }
  for (const name of AGGREGATES) byName.set(name, `a:${name}`);

  const deps = new Map<string, Set<string>>();
  const rank = new Map<string, number>();
  for (const [index, c] of components.entries()) {
    const node = `c:${c.def.code}`;
    const set = new Set<string>();
    for (const compiled of Object.values(c.expressions)) {
      for (const variable of compiled.variables) {
        const target = byName.get(variable);
        if (target) set.add(target);
      }
    }
    deps.set(node, set);
    rank.set(node, index);
  }
  for (const name of AGGREGATES) {
    const node = `a:${name}`;
    deps.set(
      node,
      new Set(
        components.filter((c) => AGGREGATE_MEMBERS[name](c.def)).map((c) => `c:${c.def.code}`),
      ),
    );
    rank.set(node, components.length + AGGREGATES.indexOf(name));
  }

  const dependents = new Map<string, string[]>();
  const pending = new Map<string, number>();
  for (const [node, set] of deps) {
    pending.set(node, set.size);
    for (const dep of set) dependents.set(dep, [...(dependents.get(dep) ?? []), node]);
  }
  const ready = [...pending].filter(([, n]) => n === 0).map(([node]) => node);
  const byRank = (a: string, b: string) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0);
  const order: string[] = [];
  while (ready.length > 0) {
    ready.sort(byRank);
    const node = ready.shift() as string;
    order.push(node);
    for (const next of dependents.get(node) ?? []) {
      const left = (pending.get(next) ?? 0) - 1;
      pending.set(next, left);
      if (left === 0) ready.push(next);
    }
  }

  if (order.length < deps.size) {
    const cycle = findCycle(deps, new Set(order));
    issue({
      code: 'CYCLE',
      path: cycle[0]?.startsWith('c:') ? `components.${cycle[0].slice(2)}` : 'components',
      message: `Circular dependency: ${cycle.map((n) => n.slice(2)).join(' → ')}`,
      cycle: cycle.map((n) => n.slice(2)),
    });
    return [];
  }

  const componentByNode = new Map(components.map((c) => [`c:${c.def.code}`, c]));
  return order.map((node) =>
    node.startsWith('c:')
      ? { type: 'component', component: componentByNode.get(node) as PreparedComponent }
      : { type: 'aggregate', name: node.slice(2) as AggregateName },
  );
}

/** Un cycle parmi les nœuds non ordonnés (pour l'expliquer à l'utilisateur) */
function findCycle(deps: ReadonlyMap<string, Set<string>>, done: ReadonlySet<string>): string[] {
  const state = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];
  const visit = (node: string): string[] | null => {
    state.set(node, 'visiting');
    stack.push(node);
    for (const dep of [...(deps.get(node) ?? [])].sort()) {
      if (done.has(dep)) continue;
      if (state.get(dep) === 'visiting') return [...stack.slice(stack.indexOf(dep)), dep];
      if (!state.has(dep)) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(node, 'visited');
    return null;
  };
  for (const node of [...deps.keys()].sort()) {
    if (done.has(node) || state.has(node)) continue;
    const found = visit(node);
    if (found) return found;
  }
  return [];
}
