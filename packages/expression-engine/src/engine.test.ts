import { describe, expect, it } from 'vitest';
import {
  ExpressionError,
  type VariableSchema,
  compile,
  evaluate,
  evaluateCondition,
  toPlain,
} from './index.js';

const schema: VariableSchema = {
  BRUT_IMPOSABLE: 'number',
  PLAFOND_CNSS: 'number',
  TAUX_CNSS_SAL: 'number',
  contractType: 'string',
  isManager: 'boolean',
  hireDate: 'date',
  today: 'date',
  'employee.grade': 'string',
  'employee.salary': 'number',
};

const run = (source: string, context: Record<string, unknown> = {}) =>
  toPlain(evaluate(compile(source, schema), schema, context).value);

const failsWith = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ExpressionError);
    expect((error as ExpressionError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
};

describe('Calcul', () => {
  it('évalue la formule de paie de référence (docs/03 §8.1) en décimal exact', () => {
    const ctx = { BRUT_IMPOSABLE: '12500.50', PLAFOND_CNSS: 6000, TAUX_CNSS_SAL: '0.0448' };
    expect(run('min(BRUT_IMPOSABLE, PLAFOND_CNSS) * TAUX_CNSS_SAL', ctx)).toBe('268.8');
  });

  it('ne souffre d’aucune erreur d’arrondi binaire', () => {
    expect(run('0.1 + 0.2 == 0.3')).toBe(true);
    expect(run('round(2.675, 2)')).toBe('2.68'); // arrondi commercial (2.675 en binaire = 2.67499…)
    expect(run('10 / 4')).toBe('2.5');
    expect(run('-(3 - 5) % 3')).toBe('2');
  });

  it('respecte les priorités et les fonctions de la liste blanche', () => {
    expect(run('1 + 2 * 3')).toBe('7');
    expect(run('max(1, 7, 3) - abs(-2) + floor(2.9) + ceil(0.1)')).toBe('8');
    expect(run('concat(upper("ab"), lower("CD"), toText(len("été")))')).toBe('ABcd3');
    expect(run('substr("MA640011100000000000000123", 5)')).toBe('0011100000000000000123');
    expect(run('substr("élève", 2, 3)')).toBe('lèv');
    expect(run('substr("abc", 3, 10)')).toBe('c');
    expect(run('replace("12 34 56", " ", "")')).toBe('123456');
    expect(run('replace("abc", "", "x")')).toBe('abc');
    expect(run('oneOf(contractType, "CDI", "CDD")', { contractType: 'CDD' })).toBe(true);
    expect(run('contains("Responsable paie", "paie")')).toBe(true);
  });

  it('lit les variables pointées (objet imbriqué ou clé plate)', () => {
    expect(run('employee.salary * 2', { employee: { salary: '1000.25' } })).toBe('2000.5');
    expect(run('employee.grade == "A"', { 'employee.grade': 'A' })).toBe(true);
  });

  it('calcule sur des dates métier sans dépendre du fuseau ni de l’horloge', () => {
    const ctx = { hireDate: '2020-03-15', today: '2026-03-14' };
    expect(run('yearsBetween(hireDate, today)', ctx)).toBe('5'); // la veille de l'anniversaire
    // Convention (identique à addMonths) : un 29/02 est atteint le 28/02 des années non bissextiles
    expect(run('yearsBetween(date("2020-02-29"), date("2026-02-28"))')).toBe('6');
    expect(run('yearsBetween(date("2020-02-29"), date("2026-02-27"))')).toBe('5');
    expect(run('addMonths(date("2026-01-31"), 1)')).toBe('2026-02-28');
    expect(run('addDays(date("2024-02-28"), 1)')).toBe('2024-02-29');
    expect(run('daysBetween(date("2026-01-01"), date("2026-12-31"))')).toBe('364');
    expect(run('monthsBetween(date("2026-03-15"), date("2026-01-20"))')).toBe('-1');
    expect(run('hireDate < today', ctx)).toBe(true);
    expect(run('year(today) * 100 + month(today)', ctx)).toBe('202603');
  });

  it('évalue les conditions et le ternaire avec court-circuit', () => {
    expect(
      run('isManager && BRUT_IMPOSABLE > 10000 ? "haut" : "standard"', {
        isManager: true,
        BRUT_IMPOSABLE: 12000,
      }),
    ).toBe('haut');
    // Le second terme n'est pas évalué : pas de division par zéro
    expect(run('false && 1 / 0 > 1')).toBe(false);
    expect(evaluateCondition(compile('!isManager', schema), schema, { isManager: false })).toBe(
      true,
    );
  });
});

describe('Valeurs absentes', () => {
  it('les compare avec ==, les propage en arithmétique, les traite comme faux en logique', () => {
    expect(run('contractType == null', {})).toBe(true);
    expect(run('contractType == "CDI"', {})).toBe(false);
    expect(run('BRUT_IMPOSABLE * 2', {})).toBeNull();
    expect(run('BRUT_IMPOSABLE > 0', {})).toBeNull();
    expect(run('coalesce(BRUT_IMPOSABLE, 0) + 1', {})).toBe('1');
    expect(evaluateCondition(compile('BRUT_IMPOSABLE > 0', schema), schema, {})).toBe(false);
    expect(run('isManager ? 1 : 2', {})).toBe('2');
  });
});

describe('Sécurité : liste blanche', () => {
  it.each([
    ['this', 'UNSUPPORTED'],
    ['[1, 2]', 'UNSUPPORTED'],
    ['employee["salary"]', 'UNSUPPORTED'],
    ['contractType.toString()', 'UNSUPPORTED'],
    ['constructor', 'UNSUPPORTED'],
    ['employee.__proto__', 'UNSUPPORTED'],
    ['employee.constructor.prototype', 'UNSUPPORTED'],
    ['1 === 1', 'UNSUPPORTED'],
    ['1 | 2', 'UNSUPPORTED'],
    ['~1', 'UNSUPPORTED'],
    ['a = 1', 'SYNTAX'],
    ['1; 2', 'UNSUPPORTED'],
    ['eval("1")', 'UNKNOWN_FUNCTION'],
    ['Function("return 1")', 'UNKNOWN_FUNCTION'],
    ['now()', 'UNKNOWN_FUNCTION'],
    ['random()', 'UNKNOWN_FUNCTION'],
    ['process', 'UNKNOWN_VARIABLE'],
    ['globalThis', 'UNKNOWN_VARIABLE'],
    ['hasOwnProperty', 'UNKNOWN_VARIABLE'],
  ])('refuse %s (%s)', (source, code) => {
    failsWith(() => compile(source, schema), code);
  });

  it('ignore les propriétés héritées du contexte (aucune lecture de prototype)', () => {
    const context = Object.create({ contractType: 'HÉRITÉ' }) as Record<string, unknown>;
    expect(run('contractType == null', context)).toBe(true);
  });
});

describe('Typage statique (vérifié à la publication)', () => {
  it.each([
    ['contractType + 1', 'TYPE_MISMATCH'],
    ['isManager > true', 'TYPE_MISMATCH'],
    ['hireDate == 3', 'TYPE_MISMATCH'],
    ['isManager ? 1 : "a"', 'TYPE_MISMATCH'],
    ['min("a")', 'TYPE_MISMATCH'],
    ['coalesce(1, "a")', 'TYPE_MISMATCH'],
    ['abs()', 'ARITY'],
    ['abs(1, 2)', 'ARITY'],
    ['oneOf(1)', 'ARITY'],
    ['unknownVar > 1', 'UNKNOWN_VARIABLE'],
  ])('refuse %s (%s)', (source, code) => {
    failsWith(() => compile(source, schema), code);
  });

  it('impose le type attendu et liste les variables utilisées', () => {
    failsWith(() => compile('BRUT_IMPOSABLE * 2', schema, { expect: 'boolean' }), 'TYPE_MISMATCH');
    const rule = compile('isManager && employee.salary > PLAFOND_CNSS', schema, {
      expect: 'boolean',
    });
    expect(rule.type).toBe('boolean');
    expect(rule.variables).toEqual(['PLAFOND_CNSS', 'employee.salary', 'isManager']);
  });
});

describe('Limites (protection contre le déni de service)', () => {
  it('refuse une expression trop longue, trop profonde ou trop volumineuse', () => {
    failsWith(() => compile(`1${' + 1'.repeat(600)}`, schema), 'LIMIT_EXCEEDED');
    failsWith(
      () => compile(`${'('.repeat(60)}1${')'.repeat(60)}`.replace(/\(/g, 'abs('), schema),
      'LIMIT_EXCEEDED',
    );
    failsWith(
      () => compile('1 + 1 + 1 + 1 + 1 + 1', schema, { limits: { maxNodes: 5 } }),
      'LIMIT_EXCEEDED',
    );
  });

  it('borne le nombre d’opérations et la taille des textes produits', () => {
    const big = compile('1 + 1 + 1 + 1', schema, { limits: { maxSteps: 3 } });
    failsWith(() => evaluate(big, schema, {}), 'LIMIT_EXCEEDED');
    const text = compile('concat(contractType, contractType, contractType)', schema, {
      limits: { maxStringLength: 10 },
    });
    failsWith(() => evaluate(text, schema, { contractType: 'abcdef' }), 'LIMIT_EXCEEDED');
  });
});

describe('Erreurs d’exécution et entrées', () => {
  it('signale division par zéro, date invalide et entrée mal typée', () => {
    failsWith(() => run('BRUT_IMPOSABLE / 0', { BRUT_IMPOSABLE: 1 }), 'DIVISION_BY_ZERO');
    failsWith(() => run('date("2026-02-30") == today', { today: '2026-01-01' }), 'INVALID_DATE');
    failsWith(() => run('BRUT_IMPOSABLE + 1', { BRUT_IMPOSABLE: 'douze' }), 'INVALID_INPUT');
    failsWith(() => run('BRUT_IMPOSABLE + 1', { BRUT_IMPOSABLE: Number.NaN }), 'INVALID_INPUT');
    failsWith(
      () => run('hireDate < today', { hireDate: '06/11/2026', today: '2026-11-06' }),
      'INVALID_DATE',
    );
    failsWith(() => run('isManager', { isManager: 'oui' }), 'INVALID_INPUT');
    failsWith(() => run('addDays(today, 1.5)', { today: '2026-01-01' }), 'INVALID_INPUT');
  });
});

describe('Explicabilité', () => {
  it('produit la trace de chaque sous-expression évaluée', () => {
    const rule = compile('min(BRUT_IMPOSABLE, PLAFOND_CNSS) * TAUX_CNSS_SAL', schema);
    const { trace, value } = evaluate(
      rule,
      schema,
      { BRUT_IMPOSABLE: 4000, PLAFOND_CNSS: 6000, TAUX_CNSS_SAL: '0.0448' },
      { trace: true },
    );
    expect(toPlain(value)).toBe('179.2');
    expect(trace).toEqual([
      { expression: 'BRUT_IMPOSABLE', value: '4000' },
      { expression: 'PLAFOND_CNSS', value: '6000' },
      { expression: 'min(BRUT_IMPOSABLE, PLAFOND_CNSS)', value: '4000' },
      { expression: 'TAUX_CNSS_SAL', value: '0.0448' },
      { expression: '(min(BRUT_IMPOSABLE, PLAFOND_CNSS) * TAUX_CNSS_SAL)', value: '179.2' },
    ]);
  });
});
