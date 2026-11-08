/** Catégories d'erreur stables (affichées et traduites par l'interface) */
export const ExpressionErrorCode = {
  SYNTAX: 'SYNTAX',
  UNSUPPORTED: 'UNSUPPORTED',
  UNKNOWN_VARIABLE: 'UNKNOWN_VARIABLE',
  UNKNOWN_FUNCTION: 'UNKNOWN_FUNCTION',
  ARITY: 'ARITY',
  TYPE_MISMATCH: 'TYPE_MISMATCH',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  INVALID_INPUT: 'INVALID_INPUT',
  DIVISION_BY_ZERO: 'DIVISION_BY_ZERO',
  INVALID_DATE: 'INVALID_DATE',
} as const;
export type ExpressionErrorCode = (typeof ExpressionErrorCode)[keyof typeof ExpressionErrorCode];

export class ExpressionError extends Error {
  constructor(
    readonly code: ExpressionErrorCode,
    message: string,
    /** Élément concerné (nom de variable, de fonction, opérateur…) */
    readonly subject?: string,
  ) {
    super(message);
    this.name = 'ExpressionError';
  }
}
