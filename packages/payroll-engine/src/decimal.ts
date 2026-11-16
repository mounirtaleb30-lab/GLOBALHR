import { Decimal } from 'decimal.js';

/** Arithmétique décimale exacte (mêmes réglages que @ghr/expression-engine) */
export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);

/** Décimal fini depuis une chaîne ; null si invalide */
export function parseDecimal(raw: unknown): Dec | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  if (typeof raw === 'string' && !/^-?\d+(\.\d+)?$/.test(raw.trim())) return null;
  try {
    const value = new D(raw);
    return value.isFinite() ? value : null;
  } catch {
    return null;
  }
}

/** Arrondi commercial (demi supérieur, en valeur absolue) */
export const roundTo = (value: Dec, digits: number) =>
  value.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);

/** Représentation fixe à `digits` décimales (« 1250.00 ») */
export const fixed = (value: Dec, digits: number) => roundTo(value, digits).toFixed(digits);
