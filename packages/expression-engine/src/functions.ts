import { ExpressionError, ExpressionErrorCode } from './errors.js';
import {
  D,
  type Dec,
  addMonthsClamped,
  completedMonths,
  daysBetween,
  formatDate,
  isDecimal,
  parseDate,
} from './runtime.js';
import type { ExprType, ExprValue } from './types.js';

type ValueType = Exclude<ExprType, 'null'>;

/**
 * Signature d'une fonction : types des paramètres (le dernier peut être répété), type du
 * résultat. `same` = tous les arguments du même type, qui est aussi celui du résultat.
 */
export interface FunctionSpec {
  params: (ValueType | 'same')[];
  /** Le dernier paramètre peut être répété (au moins `params.length` arguments) */
  variadic?: boolean;
  /** Paramètres optionnels en fin de liste */
  optional?: number;
  returns: ValueType | 'same';
  /** Appelée uniquement avec des arguments non nuls (sauf `nullSafe`) */
  impl: (args: ExprValue[]) => ExprValue;
  /** Reçoit aussi les arguments nuls (ex. coalesce) */
  nullSafe?: boolean;
  description: string;
}

const num = (v: ExprValue) => v as Dec;
const str = (v: ExprValue) => v as string;
const date = (v: ExprValue) => parseDate(v as string);
const int = (v: ExprValue, name: string) => {
  const d = num(v);
  if (!d.isInteger()) {
    throw new ExpressionError(
      ExpressionErrorCode.INVALID_INPUT,
      `${name} expects an integer`,
      name,
    );
  }
  return d.toNumber();
};

/**
 * LISTE BLANCHE des fonctions. Aucune n'accède au temps système, au hasard ou à l'extérieur :
 * une même expression avec le même contexte donne toujours le même résultat.
 */
export const FUNCTIONS: Readonly<Record<string, FunctionSpec>> = {
  min: {
    params: ['number'],
    variadic: true,
    returns: 'number',
    impl: (args) => D.min(...args.map(num)),
    description: 'Plus petite valeur',
  },
  max: {
    params: ['number'],
    variadic: true,
    returns: 'number',
    impl: (args) => D.max(...args.map(num)),
    description: 'Plus grande valeur',
  },
  abs: {
    params: ['number'],
    returns: 'number',
    impl: ([a]) => num(a!).abs(),
    description: 'Valeur absolue',
  },
  round: {
    params: ['number', 'number'],
    optional: 1,
    returns: 'number',
    impl: ([a, digits]) =>
      num(a!).toDecimalPlaces(digits ? int(digits, 'round') : 0, D.ROUND_HALF_UP),
    description: 'Arrondi commercial (nombre de décimales facultatif)',
  },
  floor: {
    params: ['number'],
    returns: 'number',
    impl: ([a]) => num(a!).floor(),
    description: 'Arrondi inférieur',
  },
  ceil: {
    params: ['number'],
    returns: 'number',
    impl: ([a]) => num(a!).ceil(),
    description: 'Arrondi supérieur',
  },
  coalesce: {
    params: ['same'],
    variadic: true,
    returns: 'same',
    nullSafe: true,
    impl: (args) => args.find((a) => a !== null) ?? null,
    description: 'Première valeur non vide',
  },
  oneOf: {
    params: ['same', 'same'],
    variadic: true,
    returns: 'boolean',
    impl: ([value, ...candidates]) =>
      candidates.some((c) => (isDecimal(value) && isDecimal(c) ? value.equals(c) : value === c)),
    description: 'Vrai si la première valeur figure parmi les suivantes',
  },
  concat: {
    params: ['string'],
    variadic: true,
    returns: 'string',
    impl: (args) => args.map(str).join(''),
    description: 'Concatène des textes',
  },
  len: {
    params: ['string'],
    returns: 'number',
    impl: ([s]) => new D([...str(s!)].length),
    description: 'Longueur d’un texte',
  },
  lower: {
    params: ['string'],
    returns: 'string',
    impl: ([s]) => str(s!).toLowerCase(),
    description: 'Minuscules',
  },
  upper: {
    params: ['string'],
    returns: 'string',
    impl: ([s]) => str(s!).toUpperCase(),
    description: 'Majuscules',
  },
  substr: {
    params: ['string', 'number', 'number'],
    optional: 1,
    returns: 'string',
    impl: ([s, start, length]) => {
      const chars = [...str(s!)];
      const from = int(start!, 'substr');
      if (from < 1) {
        throw new ExpressionError(
          ExpressionErrorCode.INVALID_INPUT,
          'substr expects a start position of 1 or more',
          'substr',
        );
      }
      const count = length === undefined || length === null ? chars.length : int(length, 'substr');
      if (count < 0) {
        throw new ExpressionError(
          ExpressionErrorCode.INVALID_INPUT,
          'substr expects a length of 0 or more',
          'substr',
        );
      }
      return chars.slice(from - 1, from - 1 + count).join('');
    },
    description:
      'Extrait d’un texte : position de départ (1 = premier caractère), longueur facultative',
  },
  replace: {
    params: ['string', 'string', 'string'],
    returns: 'string',
    impl: ([s, search, replacement]) =>
      str(search!) === '' ? str(s!) : str(s!).split(str(search!)).join(str(replacement!)),
    description: 'Remplace toutes les occurrences d’un fragment',
  },
  contains: {
    params: ['string', 'string'],
    returns: 'boolean',
    impl: ([s, sub]) => str(s!).includes(str(sub!)),
    description: 'Vrai si le texte contient le fragment',
  },
  toText: {
    params: ['number'],
    returns: 'string',
    impl: ([n]) => num(n!).toString(),
    description: 'Nombre converti en texte',
  },
  date: {
    params: ['string'],
    returns: 'date',
    impl: ([s]) => formatDate(parseDate(str(s!))),
    description: 'Date à partir d’un texte AAAA-MM-JJ',
  },
  year: {
    params: ['date'],
    returns: 'number',
    impl: ([d]) => new D(date(d!).getUTCFullYear()),
    description: 'Année',
  },
  month: {
    params: ['date'],
    returns: 'number',
    impl: ([d]) => new D(date(d!).getUTCMonth() + 1),
    description: 'Mois (1 à 12)',
  },
  day: {
    params: ['date'],
    returns: 'number',
    impl: ([d]) => new D(date(d!).getUTCDate()),
    description: 'Jour du mois',
  },
  addDays: {
    params: ['date', 'number'],
    returns: 'date',
    impl: ([d, n]) => formatDate(new Date(date(d!).getTime() + int(n!, 'addDays') * 86_400_000)),
    description: 'Ajoute des jours à une date',
  },
  addMonths: {
    params: ['date', 'number'],
    returns: 'date',
    impl: ([d, n]) => formatDate(addMonthsClamped(date(d!), int(n!, 'addMonths'))),
    description: 'Ajoute des mois (jour ramené à la fin du mois si nécessaire)',
  },
  daysBetween: {
    params: ['date', 'date'],
    returns: 'number',
    impl: ([a, b]) => new D(daysBetween(date(a!), date(b!))),
    description: 'Nombre de jours de la première à la seconde date',
  },
  monthsBetween: {
    params: ['date', 'date'],
    returns: 'number',
    impl: ([a, b]) => new D(completedMonths(date(a!), date(b!))),
    description: 'Mois révolus entre deux dates',
  },
  yearsBetween: {
    params: ['date', 'date'],
    returns: 'number',
    impl: ([a, b]) => new D(Math.trunc(completedMonths(date(a!), date(b!)) / 12)),
    description: 'Années révolues entre deux dates (âge, ancienneté)',
  },
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS).sort();
