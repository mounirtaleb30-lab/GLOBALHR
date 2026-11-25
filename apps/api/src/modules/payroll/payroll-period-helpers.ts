import { ErrorCode, type PayrollPeriodRule } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { monthBounds } from './payroll-definition.js';

/** Briques communes des périodes de paie (périodes, heures supplémentaires, corrections) */
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

export const periodViolation = (rule: PayrollPeriodRule, message: string, status = 422) =>
  new DomainError(ErrorCode.PAYROLL_PERIOD_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

/** Contrats d'une société actifs à un moment du mois (ordre : matricule) */
export function employmentsInPeriod(companyId: string, period: string) {
  const { start, end } = monthBounds(period);
  return {
    where: {
      companyId,
      hireDate: { lte: day(end) },
      OR: [{ terminationDate: null }, { terminationDate: { gte: day(start) } }],
    },
    orderBy: { employeeNumber: 'asc' as const },
  };
}

/** Une période est celle d'une société : périmètre tenant, pays ou société (sinon : refus) */
export function companyAllowed(permission: string, company: { id: string; countryCode: string }) {
  return currentTenantActor()
    .capabilities.scopesFor(permission)
    .some(
      (s) =>
        s.type === 'TENANT' ||
        (s.type === 'COUNTRY' && s.refCode === company.countryCode) ||
        (s.type === 'COMPANY' && s.refId === company.id),
    );
}

/** Version publiée en vigueur pour un mois (effet au plus tard le dernier jour du mois) */
export function inForceVersion(
  tx: TenantTransaction,
  ruleSetId: string,
  period: string,
): Promise<Prisma.PayrollRuleSetVersionGetPayload<object> | null> {
  return tx.payrollRuleSetVersion.findFirst({
    where: {
      ruleSetId,
      status: 'PUBLISHED',
      effectiveFrom: { lte: day(monthBounds(period).end) },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}
