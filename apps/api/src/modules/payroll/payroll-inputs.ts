import type { PayrollContent, PayrollHostInput } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import type { PayProfilesService } from './pay-profiles.service.js';
import { completedYears, monthBounds } from './payroll-definition.js';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const DAY_MS = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((day(to).getTime() - day(from).getTime()) / DAY_MS) + 1;

export type InputOrigin = 'RECORD' | 'LEAVE' | 'VARIABLE' | 'DEFAULT';

export interface EmploymentRef {
  id: string;
  hireDate: Date;
  seniorityDate: Date;
  terminationDate: Date | null;
}

export type HostInputsOutcome =
  | {
      ok: true;
      values: Record<PayrollHostInput, string>;
      origins: Record<PayrollHostInput, InputOrigin>;
      /** Dernier jour travaillé du mois : date de référence des éléments du dossier */
      reference: string;
    }
  | {
      ok: false;
      code: 'EMPLOYMENT_INACTIVE' | 'NO_PAY_PROFILE' | 'CURRENCY_MISMATCH';
      message: string;
    };

/**
 * Entrées « dossier » d'un contrat pour un mois (ADR-062 / ADR-063), fournies par la
 * plateforme — jamais saisies : salaire et situation en vigueur au dernier jour travaillé du
 * mois, ancienneté révolue, jours calendaires sous contrat (prorata des entrées / sorties),
 * jours d'absence non payés VALIDÉS dans le module Congés.
 */
export async function hostInputs(
  tx: TenantTransaction,
  profiles: PayProfilesService,
  employment: EmploymentRef,
  period: string,
  currency: string,
): Promise<HostInputsOutcome> {
  const { start, end } = monthBounds(period);
  const hired = iso(employment.hireDate);
  const left = employment.terminationDate ? iso(employment.terminationDate) : null;
  if (hired > end || (left !== null && left < start)) {
    return {
      ok: false,
      code: 'EMPLOYMENT_INACTIVE',
      message: 'The employment is not active during this period.',
    };
  }
  const from = hired > start ? hired : start;
  const to = left !== null && left < end ? left : end;
  const profile = await profiles.at(tx, employment.id, to);
  if (!profile) {
    return {
      ok: false,
      code: 'NO_PAY_PROFILE',
      message: 'The employee record has no pay data for this period.',
    };
  }
  if (profile.currency !== currency) {
    return {
      ok: false,
      code: 'CURRENCY_MISMATCH',
      message: `Pay data is in ${profile.currency}, the payroll rules in ${currency}.`,
    };
  }
  const leave = await tx.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT sum(d.quantity) AS total
      FROM leave_request_days d
      JOIN leave_requests r ON r.tenant_id = d.tenant_id AND r.id = d.request_id
      JOIN leave_types t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
     WHERE r.employment_id = ${employment.id}::uuid
       AND r.status = 'APPROVED'
       AND t.is_paid = false
       AND d.date BETWEEN ${from}::date AND ${to}::date`;
  const unpaid = leave[0]?.total ?? new Prisma.Decimal(0);
  const values: Record<PayrollHostInput, string> = {
    BASE_SALARY: profile.baseSalary,
    SENIORITY_YEARS: String(completedYears(iso(employment.seniorityDate), to)),
    DEPENDENTS: String(profile.dependents),
    CIMR_RATE: profile.pensionRate,
    PERIOD_DAYS: String(days(start, end)),
    EMPLOYED_DAYS: String(days(from, to)),
    LEAVE_UNPAID_DAYS: new Prisma.Decimal(unpaid).toString(),
  };
  const origins = Object.fromEntries(
    Object.keys(values).map((k) => [k, k === 'LEAVE_UNPAID_DAYS' ? 'LEAVE' : 'RECORD']),
  ) as Record<PayrollHostInput, InputOrigin>;
  return { ok: true, values, origins, reference: to };
}

/** Garde les seules entrées « dossier » que déclarent les règles (les autres sont inconnues) */
export function declaredHostInputs(
  content: PayrollContent,
  values: Record<string, string>,
): Record<string, string> {
  return declaredOf(content, 'EMPLOYEE', values);
}

/** Éléments récurrents du collaborateur que déclarent les règles (absents : défaut des règles, 0) */
export function declaredRecurringInputs(
  content: PayrollContent,
  values: Record<string, string>,
): Record<string, string> {
  return declaredOf(content, 'RECURRING', values);
}

function declaredOf(
  content: PayrollContent,
  source: 'EMPLOYEE' | 'RECURRING',
  values: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const input of content.inputs) {
    if (input.source === source && values[input.code] !== undefined) {
      out[input.code] = values[input.code] as string;
    }
  }
  return out;
}
