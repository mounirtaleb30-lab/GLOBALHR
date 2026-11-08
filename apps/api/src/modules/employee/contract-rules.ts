import { type CreateContract, ErrorCode } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { contractInclude } from './employee-mappers.js';

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export const violation = (rule: string, message: string) =>
  new DomainError(ErrorCode.ORG_STRUCTURE_VIOLATION, 422, message, [
    { path: '', code: rule, message },
  ]);

/** Contrôles d'un contrat sur sa période (emploi, type, fin, essai, chevauchement) */
export async function validateContract(
  tx: TenantTransaction,
  employment: { id: string; hireDate: Date; terminationDate: Date | null },
  c: {
    contractTypeId: string;
    startDate: Date;
    endDate: Date | null;
    probationEndDate: Date | null;
  },
  excludeContractId?: string,
) {
  const type = await tx.contractType.findUnique({ where: { id: c.contractTypeId } });
  if (!type || !type.isActive) {
    throw violation('CONTRACT_TYPE_INACTIVE', 'Unknown or inactive contract type.');
  }
  if (type.isFixedTerm && !c.endDate) {
    throw violation('CONTRACT_END_REQUIRED', 'A fixed-term contract needs an end date.');
  }
  // Durée indéterminée : pas de fin, sauf celle de l'emploi (départ)
  const endsWithEmployment =
    c.endDate && employment.terminationDate
      ? c.endDate.getTime() === employment.terminationDate.getTime()
      : false;
  if (!type.isFixedTerm && c.endDate && !endsWithEmployment) {
    throw violation(
      'CONTRACT_END_FORBIDDEN',
      'An open-ended contract has no end date (it ends with the employment).',
    );
  }
  if (c.startDate < employment.hireDate) {
    throw violation('OUTSIDE_EMPLOYMENT', 'The contract starts before the hire date.');
  }
  if (employment.terminationDate && (!c.endDate || c.endDate > employment.terminationDate)) {
    throw violation('OUTSIDE_EMPLOYMENT', 'The contract goes beyond the end of the employment.');
  }
  if (c.endDate && c.endDate <= c.startDate) {
    throw violation('CONTRACT_END_REQUIRED', 'The end date must follow the start date.');
  }
  if (
    c.probationEndDate &&
    (c.probationEndDate <= c.startDate || (c.endDate && c.probationEndDate > c.endDate))
  ) {
    throw violation('PROBATION_INVALID', 'The probation period must lie within the contract.');
  }
  const overlapping = await tx.employeeContract.count({
    where: {
      employmentId: employment.id,
      status: 'ACTIVE',
      ...(excludeContractId ? { id: { not: excludeContractId } } : {}),
      ...(c.endDate ? { startDate: { lt: c.endDate } } : {}),
      OR: [{ endDate: null }, { endDate: { gt: c.startDate } }],
    },
  });
  if (overlapping)
    throw violation('CONTRACT_OVERLAP', 'Another contract covers part of this period.');
}

/** Crée un contrat (aussi à l'embauche, dans la même transaction) ; référence automatique */
export async function createContractIn(
  tx: TenantTransaction,
  employmentId: string,
  input: CreateContract,
) {
  const actor = currentTenantActor();
  const employment = await tx.employment.findUniqueOrThrow({ where: { id: employmentId } });
  const data = {
    contractTypeId: input.contractTypeId,
    startDate: toDate(input.startDate),
    endDate: input.endDate ? toDate(input.endDate) : null,
    probationEndDate: input.probationEndDate ? toDate(input.probationEndDate) : null,
  };
  await validateContract(tx, employment, data);
  const count = await tx.employeeContract.count({ where: { employmentId } });
  const contract = await tx.employeeContract.create({
    data: {
      tenantId: actor.tenantId,
      employmentId,
      ...data,
      reference:
        input.reference ?? `${employment.employeeNumber}-${String(count + 1).padStart(2, '0')}`,
      createdBy: actor.userId,
    },
    include: contractInclude,
  });
  await recordUserAudit(tx, actor.tenantId, {
    module: 'employee',
    action: 'employee.contract_created',
    entityType: 'employee',
    entityId: employment.employeeId,
    after: { contractId: contract.id, reference: contract.reference, ...input },
  });
  return contract;
}
