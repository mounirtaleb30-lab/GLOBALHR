import { type CreatePayProfileInput, ErrorCode, type PayProfile } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessibleAmong } from '../employee/index.js';
import { assertNotOwnPayroll } from './payroll-access.js';

type ProfileRow = Prisma.EmployeePayProfileGetPayload<object>;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const RESTRICTED = 'employee.record:read_restricted' as const;
const MANAGE = 'payroll.profile:manage' as const;

/** Contexte authentifié du chiffrement du salaire : lié à la ligne */
const context = (id: string) => `pay-profile:${id}`;

/**
 * Éléments de paie du dossier (ADR-062), datés par contrat : salaire de base (C3, CHIFFRÉ),
 * personnes à charge, taux CIMR. Une nouvelle situation clôt la précédente à sa date d'effet ;
 * seule la dernière peut être supprimée (correction), ce qui rouvre la précédente.
 */
@Injectable()
export class PayProfilesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
  ) {}

  /** Contrat du périmètre de la permission, sinon « introuvable » (pas d'oracle d'existence) */
  async employmentFor(tx: TenantTransaction, employmentId: string, permission: string) {
    const employment = await tx.employment.findUnique({ where: { id: employmentId } });
    if (!employment) throw new ResourceNotFoundError();
    const allowed = await accessibleAmong(tx, permission as typeof MANAGE, [employment.employeeId]);
    if (!allowed.has(employment.employeeId)) {
      const visible = await accessibleAmong(tx, 'employee.record:read', [employment.employeeId]);
      if (visible.has(employment.employeeId)) {
        throw new ForbiddenError('Pay data of this employee requires the corresponding rights.');
      }
      throw new ResourceNotFoundError();
    }
    return employment;
  }

  async decrypt(tx: TenantTransaction, row: ProfileRow): Promise<PayProfile> {
    const salary = await this.cipher.decrypt(
      tx,
      currentTenantActor().tenantId,
      row.baseSalaryEnc,
      context(row.id),
    );
    return {
      id: row.id,
      employmentId: row.employmentId,
      validFrom: iso(row.validFrom),
      validTo: row.validTo ? iso(row.validTo) : null,
      baseSalary: salary,
      currency: row.currency,
      dependents: row.dependents,
      pensionRate: row.pensionRate.toFixed(4),
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private audit(tx: TenantTransaction, action: string, employeeId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType: 'employee',
      entityId: employeeId,
      after,
    });
  }

  /** Sérialise les écritures d'un même contrat (lecture de la dernière situation cohérente) */
  private async lock(tx: TenantTransaction, employmentId: string) {
    await tx.$queryRaw`SELECT id FROM employments WHERE id = ${employmentId}::uuid FOR UPDATE`;
  }

  /** Historique complet (C3) : lecture JOURNALISÉE */
  async list(employmentId: string): Promise<PayProfile[]> {
    return this.db.run(async (tx) => {
      const employment = await this.employmentFor(tx, employmentId, RESTRICTED);
      const rows = await tx.employeePayProfile.findMany({
        where: { employmentId },
        orderBy: { validFrom: 'desc' },
      });
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'employee',
        entityId: employment.employeeId,
        after: { field: 'pay_profile', employmentId },
      });
      const out: PayProfile[] = [];
      for (const row of rows) out.push(await this.decrypt(tx, row));
      return out;
    });
  }

  async create(employmentId: string, input: CreatePayProfileInput): Promise<PayProfile> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      // Devise par défaut : celle de la société du contrat
      const company = await tx.company.findUniqueOrThrow({
        where: { id: employment.companyId },
        select: { currencyCode: true },
      });
      const currency = input.currency ?? company.currencyCode;
      const from = day(input.validFrom);
      if (from < employment.hireDate) {
        throw new BusinessRuleError(
          ErrorCode.VALIDATION_FAILED,
          'Pay data cannot start before the hire date.',
          400,
        );
      }
      if (employment.terminationDate && from > employment.terminationDate) {
        throw new BusinessRuleError(
          ErrorCode.VALIDATION_FAILED,
          'Pay data cannot start after the termination date.',
          400,
        );
      }
      const latest = await tx.employeePayProfile.findFirst({
        where: { employmentId },
        orderBy: { validFrom: 'desc' },
      });
      if (latest && from <= latest.validFrom) {
        throw new ConflictError(
          'A pay situation already starts on or after this date: delete it first to correct it.',
        );
      }
      if (latest) {
        await tx.employeePayProfile.update({
          where: { id: latest.id },
          data: { validTo: from, updatedBy: actor.userId },
        });
      }
      const id = uuidv7();
      try {
        const row = await tx.employeePayProfile.create({
          data: {
            id,
            tenantId: actor.tenantId,
            employmentId,
            validFrom: from,
            baseSalaryEnc: await this.cipher.encrypt(
              tx,
              actor.tenantId,
              input.baseSalary,
              context(id),
            ),
            currency,
            dependents: input.dependents,
            pensionRate: new Prisma.Decimal(input.pensionRate),
            reason: input.reason ?? null,
            createdBy: actor.userId,
          },
        });
        // Montant jamais journalisé en clair : seul le fait est tracé
        await this.audit(tx, 'payroll.pay_profile_created', employment.employeeId, {
          employmentId,
          validFrom: input.validFrom,
          dependents: input.dependents,
          pensionRate: input.pensionRate,
        });
        return this.decrypt(tx, row);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.message.includes('ex_employee_pay_profiles_no_overlap')
        ) {
          throw new ConflictError('This pay situation overlaps another one.');
        }
        throw error;
      }
    });
  }

  async remove(employmentId: string, id: string): Promise<void> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const employment = await this.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const rows = await tx.employeePayProfile.findMany({
        where: { employmentId },
        orderBy: { validFrom: 'desc' },
        take: 2,
      });
      if (!rows.some((r) => r.id === id)) throw new ResourceNotFoundError();
      if (rows[0]?.id !== id) {
        throw new ConflictError('Only the latest pay situation can be deleted.');
      }
      await tx.employeePayProfile.delete({ where: { id } });
      const previous = rows[1];
      if (previous) {
        await tx.employeePayProfile.update({
          where: { id: previous.id },
          data: { validTo: null, updatedBy: actor.userId },
        });
      }
      await this.audit(tx, 'payroll.pay_profile_deleted', employment.employeeId, {
        employmentId,
        profileId: id,
      });
    });
  }

  /** Situation en vigueur à une date (null : aucune) */
  async at(tx: TenantTransaction, employmentId: string, date: string) {
    const d = day(date);
    const row = await tx.employeePayProfile.findFirst({
      where: {
        employmentId,
        validFrom: { lte: d },
        OR: [{ validTo: null }, { validTo: { gt: d } }],
      },
    });
    return row ? this.decrypt(tx, row) : null;
  }
}
