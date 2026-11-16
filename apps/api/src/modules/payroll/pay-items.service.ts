import {
  type CreatePayItemInput,
  ErrorCode,
  type PayItem,
  type PayItems,
  type PayrollContent,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { PayProfilesService } from './pay-profiles.service.js';
import { assertNotOwnPayroll } from './payroll-access.js';
import { storedContent } from './payroll-rules.service.js';

type ItemRow = Prisma.EmployeePayItemGetPayload<object>;
type Labels = PayItem['label'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const RESTRICTED = 'employee.record:read_restricted' as const;
const MANAGE = 'payroll.profile:manage' as const;
export const payItemContext = (id: string) => `pay-item:${id}`;

/** Éléments RECURRING déclarés par un contenu de règles */
export const recurringInputs = (content: PayrollContent) =>
  content.inputs.filter((i) => i.source === 'RECURRING');

/**
 * Éléments de paie récurrents propres au collaborateur (ADR-063) : prime de transport, de
 * panier… — montant mensuel CHIFFRÉ (C3), daté par contrat et par rubrique. Le code doit être
 * une entrée RECURRING des règles de paie du pays de la société. Une nouvelle valeur clôt la
 * précédente à sa date d'effet ; « arrêter » fixe une fin ; seule la dernière se supprime.
 */
@Injectable()
export class PayItemsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly profiles: PayProfilesService,
  ) {}

  /** Éléments saisissables : entrées RECURRING des versions des règles du pays (la plus récente fait foi) */
  private async available(tx: TenantTransaction, companyId: string) {
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
    const set = await tx.payrollRuleSet.findFirst({
      where: { countryCode: company.countryCode },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    const out = new Map<string, Labels>();
    for (const version of set?.versions ?? []) {
      for (const input of recurringInputs(storedContent(version.content))) {
        if (!out.has(input.code)) out.set(input.code, input.label);
      }
    }
    return out;
  }

  private async toItem(tx: TenantTransaction, row: ItemRow, labels: Map<string, Labels>) {
    const amount = await this.cipher.decrypt(
      tx,
      currentTenantActor().tenantId,
      row.amountEnc,
      payItemContext(row.id),
    );
    return {
      id: row.id,
      employmentId: row.employmentId,
      code: row.code,
      label: labels.get(row.code) ?? { fr: row.code, en: row.code, ar: row.code },
      validFrom: iso(row.validFrom),
      validTo: row.validTo ? iso(row.validTo) : null,
      amount,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    } satisfies PayItem;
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

  private async lock(tx: TenantTransaction, employmentId: string) {
    await tx.$queryRaw`SELECT id FROM employments WHERE id = ${employmentId}::uuid FOR UPDATE`;
  }

  /** Éléments du contrat (C3) : lecture JOURNALISÉE */
  async list(employmentId: string): Promise<PayItems> {
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, RESTRICTED);
      const labels = await this.available(tx, employment.companyId);
      const rows = await tx.employeePayItem.findMany({
        where: { employmentId },
        orderBy: [{ code: 'asc' }, { validFrom: 'desc' }],
      });
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'employee',
        entityId: employment.employeeId,
        after: { field: 'pay_items', employmentId },
      });
      const items: PayItem[] = [];
      for (const row of rows) items.push(await this.toItem(tx, row, labels));
      return {
        items,
        available: [...labels].map(([code, label]) => ({ code, label })),
      };
    });
  }

  async create(employmentId: string, input: CreatePayItemInput): Promise<PayItem> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const labels = await this.available(tx, employment.companyId);
      if (!labels.has(input.code)) {
        throw new BusinessRuleError(
          ErrorCode.VALIDATION_FAILED,
          'This pay item is not defined by the payroll rules of the country.',
          400,
        );
      }
      const from = day(input.validFrom);
      if (from < employment.hireDate) {
        throw new BusinessRuleError(
          ErrorCode.VALIDATION_FAILED,
          'A pay item cannot start before the hire date.',
          400,
        );
      }
      const latest = await tx.employeePayItem.findFirst({
        where: { employmentId, code: input.code },
        orderBy: { validFrom: 'desc' },
      });
      if (latest && from <= latest.validFrom) {
        throw new ConflictError(
          'This pay item already has a value starting on or after this date: delete it first to correct it.',
        );
      }
      if (latest && (latest.validTo === null || latest.validTo > from)) {
        await tx.employeePayItem.update({
          where: { id: latest.id },
          data: { validTo: from, updatedBy: actor.userId },
        });
      }
      const id = uuidv7();
      try {
        const row = await tx.employeePayItem.create({
          data: {
            id,
            tenantId: actor.tenantId,
            employmentId,
            code: input.code,
            validFrom: from,
            amountEnc: await this.cipher.encrypt(
              tx,
              actor.tenantId,
              input.amount,
              payItemContext(id),
            ),
            reason: input.reason ?? null,
            createdBy: actor.userId,
          },
        });
        // Montant jamais journalisé
        await this.audit(tx, 'payroll.pay_item_created', employment.employeeId, {
          employmentId,
          code: input.code,
          validFrom: input.validFrom,
        });
        return this.toItem(tx, row, labels);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.message.includes('ex_employee_pay_items_no_overlap')
        ) {
          throw new ConflictError('This pay item overlaps another value.');
        }
        throw error;
      }
    });
  }

  /** Arrête l'élément (premier jour sans) ; seulement sa dernière valeur */
  async end(employmentId: string, id: string, validTo: string): Promise<PayItem> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const row = await tx.employeePayItem.findFirst({ where: { id, employmentId } });
      if (!row) throw new ResourceNotFoundError();
      const latest = await tx.employeePayItem.findFirst({
        where: { employmentId, code: row.code },
        orderBy: { validFrom: 'desc' },
      });
      if (latest?.id !== row.id) {
        throw new ConflictError('Only the latest value of a pay item can be ended.');
      }
      const to = day(validTo);
      if (to <= row.validFrom) {
        throw new BusinessRuleError(
          ErrorCode.VALIDATION_FAILED,
          'The end date must follow the start date.',
          400,
        );
      }
      const updated = await tx.employeePayItem.update({
        where: { id },
        data: { validTo: to, updatedBy: actor.userId },
      });
      await this.audit(tx, 'payroll.pay_item_ended', employment.employeeId, {
        employmentId,
        code: row.code,
        validTo,
      });
      return this.toItem(tx, updated, await this.available(tx, employment.companyId));
    });
  }

  /** Correction : supprime la dernière valeur d'un élément et rouvre la précédente qu'elle clôturait */
  async remove(employmentId: string, id: string): Promise<void> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const row = await tx.employeePayItem.findFirst({ where: { id, employmentId } });
      if (!row) throw new ResourceNotFoundError();
      const values = await tx.employeePayItem.findMany({
        where: { employmentId, code: row.code },
        orderBy: { validFrom: 'desc' },
        take: 2,
      });
      if (values[0]?.id !== id) {
        throw new ConflictError('Only the latest value of a pay item can be deleted.');
      }
      await tx.employeePayItem.delete({ where: { id } });
      const previous = values[1];
      if (previous && previous.validTo?.getTime() === row.validFrom.getTime()) {
        await tx.employeePayItem.update({
          where: { id: previous.id },
          data: { validTo: null, updatedBy: actor.userId },
        });
      }
      await this.audit(tx, 'payroll.pay_item_deleted', employment.employeeId, {
        employmentId,
        code: row.code,
      });
    });
  }

  /** Montants en vigueur à une date, par code (pour le calcul de paie) */
  async at(
    tx: TenantTransaction,
    employmentId: string,
    date: string,
  ): Promise<Record<string, string>> {
    const d = day(date);
    const rows = await tx.employeePayItem.findMany({
      where: {
        employmentId,
        validFrom: { lte: d },
        OR: [{ validTo: null }, { validTo: { gt: d } }],
      },
    });
    const out: Record<string, string> = {};
    for (const row of rows) {
      out[row.code] = await this.cipher.decrypt(
        tx,
        currentTenantActor().tenantId,
        row.amountEnc,
        payItemContext(row.id),
      );
    }
    return out;
  }
}
