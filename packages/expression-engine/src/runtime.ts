import { Decimal } from 'decimal.js';
import { ExpressionError, ExpressionErrorCode } from './errors.js';
import type { ExprType, ExprValue, PlainValue } from './types.js';

/**
 * Décimal dédié au moteur (34 chiffres significatifs, arrondi commercial) : aucune
 * modification de la configuration globale de decimal.js.
 */
export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const isDecimal = (v: unknown): v is Dec => v instanceof D || Decimal.isDecimal(v);

// ---------------------------------------------------------------------------
// Dates métier ISO (AAAA-MM-JJ), calculées en UTC : aucune dépendance au fuseau local
// ---------------------------------------------------------------------------
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function parseDate(value: string): Date {
  const m = ISO_DATE.exec(value);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) {
      return date;
    }
  }
  throw new ExpressionError(ExpressionErrorCode.INVALID_DATE, `Invalid date: ${value}`, value);
}

export const formatDate = (date: Date) => date.toISOString().slice(0, 10);

export function addMonthsClamped(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), lastDay)),
  );
}

/** Mois révolus entre deux dates (négatif si `to` précède `from`) */
export function completedMonths(from: Date, to: Date): number {
  const sign = to >= from ? 1 : -1;
  const [a, b] = sign === 1 ? [from, to] : [to, from];
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (addMonthsClamped(a, months) > b) months--;
  return sign * months;
}

export const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / DAY_MS);

// ---------------------------------------------------------------------------
// Conversion des valeurs d'entrée (contexte) et de sortie
// ---------------------------------------------------------------------------
export function coerceInput(
  name: string,
  type: Exclude<ExprType, 'null'>,
  raw: unknown,
): ExprValue {
  if (raw === null || raw === undefined) return null;
  const invalid = () =>
    new ExpressionError(
      ExpressionErrorCode.INVALID_INPUT,
      `Variable ${name} must be of type ${type}`,
      name,
    );
  switch (type) {
    case 'number': {
      if (isDecimal(raw)) return new D(raw.toString());
      if (
        (typeof raw === 'number' && Number.isFinite(raw)) ||
        (typeof raw === 'string' && raw.trim() !== '')
      ) {
        try {
          const value = new D(raw);
          if (value.isFinite()) return value;
        } catch {
          // valeur non numérique : erreur ci-dessous
        }
      }
      throw invalid();
    }
    case 'string':
      if (typeof raw !== 'string') throw invalid();
      return raw;
    case 'boolean':
      if (typeof raw !== 'boolean') throw invalid();
      return raw;
    case 'date':
      if (typeof raw !== 'string') throw invalid();
      parseDate(raw);
      return raw;
  }
}

export function toPlain(value: ExprValue): PlainValue {
  return isDecimal(value) ? value.toString() : value;
}
