import {
  type AmendContract,
  type ContractType,
  type CreateContract,
  type CreateTermination,
  type Deadline,
  OFFBOARDING_TASKS,
  type TerminationReason,
  type createContractTypeSchema,
  type createTerminationReasonSchema,
  type renewContractSchema,
  type updateContractTypeSchema,
  type updateTerminationReasonSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction, disableLeaversAccessTx } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { createContractIn, validateContract, violation } from './contract-rules.js';
import { contractInclude, toContractType } from './employee-mappers.js';
import { readableDocumentsWhere } from './document-access.js';
import { accessibleAmong, employeeWhere, utcToday } from './employee-scope.js';
import { EmployeesService } from './employees.service.js';

const MANAGE = 'employee.record:manage' as const;
const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;

const toReason = (r: {
  id: string;
  code: string;
  labels: Prisma.JsonValue;
  countryCode: string | null;
  isActive: boolean;
}): TerminationReason => ({
  id: r.id,
  code: r.code,
  labels: labelsOf(r.labels),
  countryCode: r.countryCode,
  isActive: r.isActive,
});

/**
 * Cycle de vie de l'emploi (T5-06 / T5-08, ADR-054) : contrats, avenants, renouvellements,
 * échéances, départs (fermeture datée de l'emploi, des affectations et des contrats, tâches
 * de départ, retrait automatique des accès) et leurs référentiels.
 */
@Injectable()
export class LifecycleService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly employees: EmployeesService,
    private readonly capabilities: CapabilityService,
  ) {}

  private async audit(tx: TenantTransaction, action: string, employeeId: string, after: unknown) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'employee',
      action,
      entityType: 'employee',
      entityId: employeeId,
      after,
    });
  }

  /** Emploi dont le dossier relève du périmètre de GESTION de l'acteur */
  private async managedEmployment(tx: TenantTransaction, employmentId: string) {
    const employment = await tx.employment.findUnique({ where: { id: employmentId } });
    if (!employment) throw new ResourceNotFoundError();
    if (!(await accessibleAmong(tx, MANAGE, [employment.employeeId])).has(employment.employeeId)) {
      if ((await accessibleAmong(tx, 'employee.record:read', [employment.employeeId])).size) {
        throw new ForbiddenError(
          'This employee record is outside the scope of your management rights.',
        );
      }
      throw new ResourceNotFoundError();
    }
    return employment;
  }

  // -------------------------------------------------------------------------
  // Référentiels
  // -------------------------------------------------------------------------
  async contractTypes(): Promise<ContractType[]> {
    return this.db.run(async (tx) =>
      (await tx.contractType.findMany({ orderBy: [{ isActive: 'desc' }, { code: 'asc' }] })).map(
        toContractType,
      ),
    );
  }

  async createContractType(input: z.infer<typeof createContractTypeSchema>): Promise<ContractType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      try {
        const row = await tx.contractType.create({
          data: { ...input, tenantId: actor.tenantId, createdBy: actor.userId },
        });
        await recordUserAudit(tx, actor.tenantId, {
          module: 'employee',
          action: 'contract_type.created',
          entityType: 'contract_type',
          entityId: row.id,
          after: input,
        });
        return toContractType(row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A contract type with this code already exists.');
        }
        throw error;
      }
    });
  }

  async updateContractType(
    id: string,
    input: z.infer<typeof updateContractTypeSchema>,
  ): Promise<ContractType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.contractType.findUnique({ where: { id }, select: { id: true } })))
        throw new ResourceNotFoundError();
      const row = await tx.contractType.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'contract_type.updated',
        entityType: 'contract_type',
        entityId: id,
        after: input,
      });
      return toContractType(row);
    });
  }

  async terminationReasons(): Promise<TerminationReason[]> {
    return this.db.run(async (tx) =>
      (
        await tx.terminationReason.findMany({ orderBy: [{ isActive: 'desc' }, { code: 'asc' }] })
      ).map(toReason),
    );
  }

  async createTerminationReason(
    input: z.infer<typeof createTerminationReasonSchema>,
  ): Promise<TerminationReason> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      try {
        const row = await tx.terminationReason.create({
          data: {
            code: input.code,
            labels: input.labels,
            countryCode: input.countryCode ?? null,
            tenantId: actor.tenantId,
            createdBy: actor.userId,
          },
        });
        await recordUserAudit(tx, actor.tenantId, {
          module: 'employee',
          action: 'termination_reason.created',
          entityType: 'termination_reason',
          entityId: row.id,
          after: input,
        });
        return toReason(row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A termination reason with this code already exists.');
        }
        throw error;
      }
    });
  }

  async updateTerminationReason(
    id: string,
    input: z.infer<typeof updateTerminationReasonSchema>,
  ): Promise<TerminationReason> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.terminationReason.findUnique({ where: { id }, select: { id: true } })))
        throw new ResourceNotFoundError();
      const row = await tx.terminationReason.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'termination_reason.updated',
        entityType: 'termination_reason',
        entityId: id,
        after: input,
      });
      return toReason(row);
    });
  }

  // -------------------------------------------------------------------------
  // Contrats
  // -------------------------------------------------------------------------
  async createContract(employmentId: string, input: CreateContract) {
    const employeeId = await this.db.run(async (tx) => {
      const employment = await this.managedEmployment(tx, employmentId);
      await createContractIn(tx, employmentId, input);
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  private async managedContract(tx: TenantTransaction, contractId: string) {
    const contract = await tx.employeeContract.findUnique({
      where: { id: contractId },
      include: contractInclude,
    });
    if (!contract) throw new ResourceNotFoundError();
    const employment = await this.managedEmployment(tx, contract.employmentId);
    return { contract, employment };
  }

  async amendContract(contractId: string, input: AmendContract) {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const { contract, employment } = await this.managedContract(tx, contractId);
      if (contract.status === 'CANCELLED')
        throw violation('CONTRACT_NOT_RENEWABLE', 'The contract is cancelled.');
      let previousValue: string | null = null;
      let newValue: string | null = null;
      if (input.kind === 'EXTENSION') {
        if (!contract.contractType.isFixedTerm || !contract.endDate) {
          throw violation('CONTRACT_END_FORBIDDEN', 'Only a fixed-term contract can be extended.');
        }
        const endDate = toDate(input.newEndDate!);
        await validateContract(tx, employment, { ...contract, endDate }, contract.id);
        previousValue = toIso(contract.endDate);
        newValue = input.newEndDate!;
        await tx.employeeContract.update({
          where: { id: contract.id },
          data: { endDate, updatedBy: actor.userId },
        });
      } else if (input.kind === 'PROBATION_CHANGE') {
        const probationEndDate = input.newProbationEndDate
          ? toDate(input.newProbationEndDate)
          : null;
        await validateContract(tx, employment, { ...contract, probationEndDate }, contract.id);
        previousValue = contract.probationEndDate ? toIso(contract.probationEndDate) : null;
        newValue = input.newProbationEndDate ?? null;
        await tx.employeeContract.update({
          where: { id: contract.id },
          data: { probationEndDate, updatedBy: actor.userId },
        });
      }
      await tx.contractAmendment.create({
        data: {
          tenantId: actor.tenantId,
          contractId: contract.id,
          kind: input.kind,
          effectiveDate: toDate(input.effectiveDate),
          description: input.description,
          previousValue,
          newValue,
          createdBy: actor.userId,
        },
      });
      await this.audit(tx, 'employee.contract_amended', employment.employeeId, {
        contractId,
        kind: input.kind,
        previousValue,
        newValue,
      });
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  /** Renouvellement : nouveau contrat commençant à la fin du précédent */
  async renewContract(contractId: string, input: z.infer<typeof renewContractSchema>) {
    const employeeId = await this.db.run(async (tx) => {
      const { contract, employment } = await this.managedContract(tx, contractId);
      if (contract.status === 'CANCELLED' || !contract.endDate) {
        throw violation(
          'CONTRACT_NOT_RENEWABLE',
          'Only a contract with an end date can be renewed.',
        );
      }
      const renewed = await createContractIn(tx, contract.employmentId, {
        contractTypeId: input.contractTypeId ?? contract.contractTypeId,
        startDate: toIso(contract.endDate),
        endDate: input.endDate ?? null,
        probationEndDate: input.probationEndDate ?? null,
      });
      await tx.employeeContract.update({
        where: { id: renewed.id },
        data: { renewedFromId: contract.id },
      });
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  /** Annulation (erreur de saisie) : le contrat reste tracé, avec ses avenants */
  async cancelContract(contractId: string) {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const { contract, employment } = await this.managedContract(tx, contractId);
      if (contract.status !== 'CANCELLED') {
        await tx.employeeContract.update({
          where: { id: contract.id },
          data: { status: 'CANCELLED', updatedBy: actor.userId },
        });
        await this.audit(tx, 'employee.contract_cancelled', employment.employeeId, { contractId });
      }
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  /** Échéances (fins de contrat à durée déterminée, fins d'essai) des dossiers lisibles */
  async deadlines(days: number): Promise<Deadline[]> {
    const today = utcToday();
    const until = addDays(today, days);
    return this.db.run(async (tx) => {
      const scope = await employeeWhere(tx, 'employee.record:read');
      if (!scope) return [];
      const contracts = await tx.employeeContract.findMany({
        where: {
          status: 'ACTIVE',
          employment: {
            employee: scope,
            OR: [{ terminationDate: null }, { terminationDate: { gt: today } }],
          },
          OR: [
            { endDate: { gte: today, lte: until }, contractType: { isFixedTerm: true } },
            { probationEndDate: { gte: today, lte: until } },
          ],
        },
        include: {
          contractType: true,
          employment: {
            select: {
              company: { select: { code: true } },
              employee: {
                select: {
                  id: true,
                  personalInfo: {
                    where: { OR: [{ validTo: null }, { validTo: { gt: today } }] },
                    orderBy: { validFrom: 'asc' },
                    take: 1,
                    select: { firstName: true, lastName: true, preferredName: true },
                  },
                },
              },
            },
          },
        },
        take: 500,
      });
      const items: Deadline[] = [];
      for (const c of contracts) {
        const p = c.employment.employee.personalInfo[0];
        const base = {
          employee: {
            id: c.employment.employee.id,
            displayName: p ? (p.preferredName ?? `${p.firstName} ${p.lastName}`) : '—',
          },
          refId: c.id,
          labels: labelsOf(c.contractType.labels),
          companyCode: c.employment.company.code,
        };
        if (c.endDate && c.contractType.isFixedTerm && c.endDate >= today && c.endDate <= until) {
          items.push({ kind: 'CONTRACT_END', date: toIso(c.endDate), ...base });
        }
        if (c.probationEndDate && c.probationEndDate >= today && c.probationEndDate <= until) {
          items.push({ kind: 'PROBATION_END', date: toIso(c.probationEndDate), ...base });
        }
      }
      // Documents qui expirent : uniquement ceux que l'utilisateur peut lire (confidentialité)
      const readable = await readableDocumentsWhere(tx);
      if (readable) {
        const documents = await tx.employeeDocument.findMany({
          where: { AND: [readable, { expiresOn: { gte: today, lte: until } }] },
          include: {
            documentType: { select: { labels: true } },
            employee: {
              select: {
                id: true,
                personalInfo: {
                  where: { OR: [{ validTo: null }, { validTo: { gt: today } }] },
                  orderBy: { validFrom: 'asc' },
                  take: 1,
                  select: { firstName: true, lastName: true, preferredName: true },
                },
              },
            },
          },
          take: 500,
        });
        for (const d of documents) {
          const p = d.employee.personalInfo[0];
          items.push({
            kind: 'DOCUMENT_EXPIRY',
            date: toIso(d.expiresOn!),
            employee: {
              id: d.employee.id,
              displayName: p ? (p.preferredName ?? `${p.firstName} ${p.lastName}`) : '—',
            },
            refId: d.id,
            labels: labelsOf(d.documentType.labels),
            companyCode: null,
          });
        }
      }
      return items.sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  // -------------------------------------------------------------------------
  // Départs
  // -------------------------------------------------------------------------
  async terminate(employmentId: string, input: CreateTermination) {
    const actor = currentTenantActor();
    let disabled = 0;
    const employeeId = await this.db.run(async (tx) => {
      const employment = await this.managedEmployment(tx, employmentId);
      const reason = await tx.terminationReason.findUnique({ where: { id: input.reasonId } });
      if (!reason || !reason.isActive)
        throw violation('REASON_INACTIVE', 'Unknown or inactive termination reason.');
      const lastWorkingDay = toDate(input.lastWorkingDay);
      const terminationDate = addDays(lastWorkingDay, 1);
      if (lastWorkingDay < employment.hireDate)
        throw violation('OUTSIDE_EMPLOYMENT', 'The last working day precedes the hire date.');
      if (
        employment.terminationDate ||
        (await tx.employeeTermination.count({ where: { employmentId, status: 'PLANNED' } }))
      ) {
        throw violation(
          'ALREADY_TERMINATED',
          'A termination is already recorded for this employment.',
        );
      }
      // Rien de planifié après la sortie (affectations, contrats, mouvements en attente)
      const planned =
        (await tx.employeeAssignment.count({
          where: { employmentId, validFrom: { gte: terminationDate } },
        })) +
        (await tx.employeeContract.count({
          where: { employmentId, status: 'ACTIVE', startDate: { gte: terminationDate } },
        })) +
        (await tx.employeeMovement.count({ where: { employmentId, status: 'PENDING_APPROVAL' } }));
      if (planned)
        throw violation(
          'PLANNED_CHANGES',
          'Changes, contracts or requests are planned after the leaving date.',
        );
      // Équipe à réaffecter d'abord (un manager doit être en poste sur toute la période)
      const reports = await tx.employeeAssignment.count({
        where: {
          managerEmploymentId: employmentId,
          OR: [{ validTo: null }, { validTo: { gt: terminationDate } }],
        },
      });
      if (reports)
        throw violation(
          'HAS_REPORTS',
          'Team members still report to this employee after the leaving date.',
        );

      // Fermeture datée : affectation en cours, puis contrats, puis l'emploi
      await tx.employeeAssignment.updateMany({
        where: {
          employmentId,
          validFrom: { lt: terminationDate },
          OR: [{ validTo: null }, { validTo: { gt: terminationDate } }],
        },
        data: { validTo: terminationDate, updatedBy: actor.userId },
      });
      const contracts = await tx.employeeContract.findMany({
        where: {
          employmentId,
          status: 'ACTIVE',
          OR: [{ endDate: null }, { endDate: { gt: terminationDate } }],
        },
      });
      for (const c of contracts) {
        await tx.employeeContract.update({
          where: { id: c.id },
          data: { endDate: terminationDate, updatedBy: actor.userId },
        });
        await tx.contractAmendment.create({
          data: {
            tenantId: actor.tenantId,
            contractId: c.id,
            kind: 'TERMINATION',
            effectiveDate: terminationDate,
            description: 'Fin anticipée par le départ',
            previousValue: c.endDate ? toIso(c.endDate) : null,
            newValue: toIso(terminationDate),
            createdBy: actor.userId,
          },
        });
      }
      await tx.employment.update({
        where: { id: employmentId },
        data: { terminationDate, updatedBy: actor.userId, version: { increment: 1 } },
      });
      const termination = await tx.employeeTermination.create({
        data: {
          tenantId: actor.tenantId,
          employmentId,
          reasonId: reason.id,
          noticeDate: input.noticeDate ? toDate(input.noticeDate) : null,
          lastWorkingDay,
          terminationDate,
          rehireEligible: input.rehireEligible,
          comment: input.comment ?? null,
          createdBy: actor.userId,
        },
      });
      await tx.offboardingTask.createMany({
        data: OFFBOARDING_TASKS.map((code) => ({
          tenantId: actor.tenantId,
          terminationId: termination.id,
          code,
        })),
      });
      await this.audit(tx, 'employee.terminated', employment.employeeId, {
        employmentId,
        terminationId: termination.id,
        reason: reason.code,
        lastWorkingDay: input.lastWorkingDay,
        contractsEnded: contracts.length,
      });
      // Sortie déjà effective : accès retirés immédiatement (sinon, par le worker à la date)
      if (terminationDate <= utcToday())
        disabled = await disableLeaversAccessTx(tx, actor.tenantId);
      return employment.employeeId;
    });
    if (disabled) this.capabilities.invalidateTenant(actor.tenantId);
    return this.employees.detail(employeeId);
  }

  private async managedTermination(tx: TenantTransaction, terminationId: string) {
    const termination = await tx.employeeTermination.findUnique({ where: { id: terminationId } });
    if (!termination || termination.status === 'CANCELLED') throw new ResourceNotFoundError();
    const employment = await this.managedEmployment(tx, termination.employmentId);
    return { termination, employment };
  }

  /** Annulation d'un départ PAS ENCORE EFFECTIF : l'emploi, l'affectation et les contrats reprennent */
  async cancelTermination(terminationId: string) {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const { termination, employment } = await this.managedTermination(tx, terminationId);
      if (termination.terminationDate <= utcToday()) {
        throw violation(
          'TERMINATION_EFFECTIVE',
          'The leaving date has passed: the termination can no longer be cancelled.',
        );
      }
      const td = termination.terminationDate;
      await tx.employment.update({
        where: { id: employment.id },
        data: { terminationDate: null, updatedBy: actor.userId, version: { increment: 1 } },
      });
      await tx.employeeAssignment.updateMany({
        where: { employmentId: employment.id, validTo: td },
        data: { validTo: null, updatedBy: actor.userId },
      });
      const amendments = await tx.contractAmendment.findMany({
        where: {
          kind: 'TERMINATION',
          newValue: toIso(td),
          contract: { employmentId: employment.id, status: 'ACTIVE' },
        },
      });
      for (const a of amendments) {
        await tx.employeeContract.update({
          where: { id: a.contractId },
          data: {
            endDate: a.previousValue ? toDate(a.previousValue) : null,
            updatedBy: actor.userId,
          },
        });
        await tx.contractAmendment.create({
          data: {
            tenantId: actor.tenantId,
            contractId: a.contractId,
            kind: 'OTHER',
            effectiveDate: td,
            description: 'Départ annulé : fin de contrat rétablie',
            previousValue: toIso(td),
            newValue: a.previousValue,
            createdBy: actor.userId,
          },
        });
      }
      await tx.employeeTermination.update({
        where: { id: terminationId },
        data: { status: 'CANCELLED', updatedBy: actor.userId },
      });
      await this.audit(tx, 'employee.termination_cancelled', employment.employeeId, {
        terminationId,
      });
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  async setTask(terminationId: string, code: (typeof OFFBOARDING_TASKS)[number], done: boolean) {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const { employment } = await this.managedTermination(tx, terminationId);
      await tx.offboardingTask.updateMany({
        where: { terminationId, code },
        data: done ? { doneAt: new Date(), doneBy: actor.userId } : { doneAt: null, doneBy: null },
      });
      await this.audit(tx, 'employee.offboarding_task', employment.employeeId, {
        terminationId,
        code,
        done,
      });
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }
}
