import type { Decimal } from 'decimal.js';

/**
 * Types du langage. `date` = date métier ISO `AAAA-MM-JJ` (pas d'heure, pas de fuseau).
 * `null` est compatible avec tous les types (valeur absente).
 */
export type ExprType = 'number' | 'string' | 'boolean' | 'date' | 'null';

/** Déclaration des variables disponibles : nom (éventuellement pointé, ex. `employee.grade`) → type */
export type VariableSchema = Readonly<Record<string, Exclude<ExprType, 'null'>>>;

/** Valeur à l'exécution : les nombres sont des décimaux exacts, les dates des chaînes ISO */
export type ExprValue = Decimal | string | boolean | null;

/** Valeur « simple » renvoyée aux appelants (JSON) : nombres sous forme de chaîne décimale */
export type PlainValue = string | boolean | null;

export interface TraceEntry {
  /** Sous-expression évaluée (réécrite depuis l'AST) */
  expression: string;
  /** Résultat, sous forme simple */
  value: PlainValue;
}

export interface EvaluationResult {
  value: ExprValue;
  /** Type statique de l'expression */
  type: ExprType;
  trace?: TraceEntry[];
}

export interface EngineLimits {
  /** Longueur maximale du texte de l'expression */
  maxLength: number;
  /** Profondeur maximale de l'arbre syntaxique */
  maxDepth: number;
  /** Nombre maximal de nœuds de l'arbre */
  maxNodes: number;
  /** Nombre maximal d'opérations par évaluation */
  maxSteps: number;
  /** Longueur maximale d'une chaîne produite */
  maxStringLength: number;
}

export const DEFAULT_LIMITS: EngineLimits = {
  maxLength: 2_000,
  maxDepth: 40,
  maxNodes: 400,
  maxSteps: 10_000,
  maxStringLength: 10_000,
};
