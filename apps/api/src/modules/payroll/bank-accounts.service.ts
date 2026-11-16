import {
  type BankAccount,
  type BankAccountNumber,
  ErrorCode,
  type createBankAccountSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { accessHolders, accessibleAmong } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import { PayProfilesService } from './pay-profiles.service.js';
import { assertNotOwnPayroll } from './payroll-access.js';

const RESTRICTED = 'employee.record:read_restricted' as const;
const MANAGE = 'payroll.bank:manage' as const;
const VALIDATE = 'payroll.bank:validate' as const;
export const bankAccountContext = (id: string) => `bank-account:${id}`;

type Row = Prisma.EmployeeBankAccountGetPayload<object>;

/** Compte validé d'un contrat, déchiffré (pour les virements) */
export interface ActiveBankAccount {
  scheme: 'IBAN' | 'OTHER';
  identifier: string;
  bic: string | null;
  holderName: string;
  bankName: string | null;
}

const sod = (message: string) => new DomainError(ErrorCode.SOD_VIOLATION, 403, message);

/**
 * Coordonnées bancaires des contrats (ADR-065) : numéro CHIFFRÉ (C3). Tout changement est une
 * DEMANDE ; elle n'est utilisée dans un virement qu'une fois VALIDÉE par une autre personne
 * habilitée (jamais son auteur, jamais l'intéressé) — protection contre le détournement de
 * salaire. Une demande validée remplace le compte précédent ; rien n'est jamais supprimé.
 */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly profiles: PayProfilesService,
    private readonly capabilities: CapabilityService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Nom du collaborateur et compte lié (notifications, ADR-066) */
  private async employeeOf(tx: TenantTransaction, employeeId: string) {
    const today = new Date();
    const employee = await tx.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: {
        userId: true,
        personalInfo: {
          where: { OR: [{ validTo: null }, { validTo: { gt: today } }] },
          orderBy: { validFrom: 'asc' },
          take: 1,
          select: { firstName: true, lastName: true, preferredName: true },
        },
      },
    });
    const p = employee.personalInfo[0];
    return {
      userId: employee.userId,
      displayName: p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—',
    };
  }

  /**
   * Changement saisi : les validateurs habilités SUR ce collaborateur sont prévenus — jamais
   * l'auteur, jamais l'intéressé. Décision : l'auteur de la demande est prévenu.
   */
  private async notifyBank(
    tx: TenantTransaction,
    eventType:
      | 'payroll.bank_change_pending'
      | 'payroll.bank_change_approved'
      | 'payroll.bank_change_rejected',
    row: { id: string; employmentId: string; requestedBy: string; decisionComment?: string | null },
    employeeId: string,
  ) {
    const actor = currentTenantActor();
    const employee = await this.employeeOf(tx, employeeId);
    const actorName = (
      await tx.user.findUnique({ where: { id: actor.userId }, select: { displayName: true } })
    )?.displayName;
    const recipients =
      eventType === 'payroll.bank_change_pending'
        ? await accessHolders(tx, this.capabilities, VALIDATE, employeeId)
        : [row.requestedBy];
    await this.notifications.notify(tx, {
      eventType,
      recipients,
      exclude: [actor.userId, employee.userId],
      values: {
        employeeName: employee.displayName,
        requestedByName: actorName ?? null,
        decidedByName: actorName ?? null,
        comment: row.decisionComment ?? null,
      },
      link: `/app/employees/${employeeId}`,
      entity: { type: 'employee', id: employeeId },
      dedupKey: `${eventType}:${row.id}`,
    });
  }

  private async users(tx: TenantTransaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    const rows = wanted.length
      ? await tx.user.findMany({
          where: { id: { in: wanted } },
          select: { id: true, displayName: true },
        })
      : [];
    const names = new Map(rows.map((u) => [u.id, u.displayName]));
    return (id: string | null) => (id ? { id, displayName: names.get(id) ?? '—' } : null);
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

  /** Coordonnées du contrat (masquées) : lecture restreinte, journalisée */
  async list(employmentId: string): Promise<BankAccount[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, RESTRICTED);
      const rows = await tx.employeeBankAccount.findMany({
        where: { employmentId },
        orderBy: { requestedAt: 'desc' },
      });
      const user = await this.users(
        tx,
        rows.flatMap((r) => [r.requestedBy, r.decidedBy]),
      );
      const employee = await tx.employee.findUniqueOrThrow({
        where: { id: employment.employeeId },
        select: { userId: true },
      });
      const validator =
        employee.userId !== actor.userId &&
        (await accessibleAmong(tx, VALIDATE, [employment.employeeId])).has(employment.employeeId);
      await this.audit(tx, 'employee.sensitive_read', employment.employeeId, {
        field: 'bank_accounts',
        employmentId,
      });
      return rows.map((r) => this.toDto(r, user, validator));
    });
  }

  private toDto(
    r: Row,
    user: (id: string | null) => { id: string; displayName: string } | null,
    validator: boolean,
  ): BankAccount {
    const actor = currentTenantActor();
    return {
      id: r.id,
      employmentId: r.employmentId,
      scheme: r.scheme,
      holderName: r.holderName,
      bankName: r.bankName,
      masked: `•••• ${r.accountLast4}`,
      status: r.status,
      requestedBy: user(r.requestedBy),
      requestedAt: r.requestedAt.toISOString(),
      decidedBy: user(r.decidedBy),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionComment: r.decisionComment,
      endedAt: r.endedAt?.toISOString() ?? null,
      canDecide: r.status === 'PENDING' && validator && r.requestedBy !== actor.userId,
      canCancel: r.status === 'PENDING' && r.requestedBy === actor.userId,
    };
  }

  /** Numéro complet (pour le contrôler contre le RIB fourni) : lecture journalisée */
  async reveal(employmentId: string, id: string): Promise<BankAccountNumber> {
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, RESTRICTED);
      const row = await tx.employeeBankAccount.findFirst({ where: { id, employmentId } });
      if (!row) throw new ResourceNotFoundError();
      await this.audit(tx, 'employee.sensitive_read', employment.employeeId, {
        field: 'bank_account.number',
        employmentId,
        bankAccountId: id,
      });
      return this.decrypt(tx, row);
    });
  }

  private async decrypt(tx: TenantTransaction, row: Row): Promise<BankAccountNumber> {
    const plain = await this.cipher.decrypt(
      tx,
      currentTenantActor().tenantId,
      row.accountEnc,
      bankAccountContext(row.id),
    );
    const { identifier, bic } = JSON.parse(plain) as { identifier: string; bic: string | null };
    return { identifier, bic };
  }

  /** Demande de changement : jamais utilisée avant sa validation par une autre personne */
  async request(
    employmentId: string,
    input: z.output<typeof createBankAccountSchema>,
  ): Promise<BankAccount> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, MANAGE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const pending = await tx.employeeBankAccount.findFirst({
        where: { employmentId, status: 'PENDING' },
      });
      if (pending) {
        throw new ConflictError(
          'A bank detail change is already waiting for approval: decide or withdraw it first.',
        );
      }
      const id = uuidv7();
      const row = await tx.employeeBankAccount.create({
        data: {
          id,
          tenantId: actor.tenantId,
          employmentId,
          scheme: input.scheme,
          holderName: input.holderName,
          bankName: input.bankName || null,
          accountEnc: await this.cipher.encrypt(
            tx,
            actor.tenantId,
            JSON.stringify({ identifier: input.identifier, bic: input.bic || null }),
            bankAccountContext(id),
          ),
          accountLast4: input.identifier.slice(-4),
          requestedBy: actor.userId,
        },
      });
      // Numéro jamais journalisé (4 derniers caractères seulement)
      await this.audit(tx, 'payroll.bank_account_requested', employment.employeeId, {
        employmentId,
        bankAccountId: id,
        scheme: input.scheme,
        last4: row.accountLast4,
      });
      await this.notifyBank(tx, 'payroll.bank_change_pending', row, employment.employeeId);
      const user = await this.users(tx, [actor.userId]);
      return this.toDto(row, user, false);
    });
  }

  private async pendingFor(tx: TenantTransaction, employmentId: string, id: string) {
    const row = await tx.employeeBankAccount.findFirst({ where: { id, employmentId } });
    if (!row) throw new ResourceNotFoundError();
    if (row.status !== 'PENDING') throw new ConflictError('This request has already been decided.');
    return row;
  }

  /** Validation par une AUTRE personne : le compte devient celui des virements */
  async validate(employmentId: string, id: string, comment?: string): Promise<BankAccount> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, VALIDATE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      await this.lock(tx, employmentId);
      const row = await this.pendingFor(tx, employmentId, id);
      if (row.requestedBy === actor.userId) {
        throw sod('You cannot approve your own bank detail request: another person must do it.');
      }
      const now = new Date();
      await tx.employeeBankAccount.updateMany({
        where: { employmentId, status: 'ACTIVE' },
        data: { status: 'SUPERSEDED', endedAt: now },
      });
      const updated = await tx.employeeBankAccount.update({
        where: { id },
        data: {
          status: 'ACTIVE',
          decidedBy: actor.userId,
          decidedAt: now,
          decisionComment: comment || null,
        },
      });
      await this.audit(tx, 'payroll.bank_account_validated', employment.employeeId, {
        employmentId,
        bankAccountId: id,
        last4: row.accountLast4,
      });
      await this.notifyBank(tx, 'payroll.bank_change_approved', updated, employment.employeeId);
      const user = await this.users(tx, [updated.requestedBy, updated.decidedBy]);
      return this.toDto(updated, user, false);
    });
  }

  async reject(employmentId: string, id: string, comment: string): Promise<BankAccount> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, VALIDATE);
      await assertNotOwnPayroll(tx, employment.employeeId);
      const row = await this.pendingFor(tx, employmentId, id);
      if (row.requestedBy === actor.userId) {
        throw sod('You cannot decide on your own bank detail request: withdraw it instead.');
      }
      const updated = await tx.employeeBankAccount.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedBy: actor.userId,
          decidedAt: new Date(),
          decisionComment: comment,
        },
      });
      await this.audit(tx, 'payroll.bank_account_rejected', employment.employeeId, {
        employmentId,
        bankAccountId: id,
      });
      await this.notifyBank(tx, 'payroll.bank_change_rejected', updated, employment.employeeId);
      const user = await this.users(tx, [updated.requestedBy, updated.decidedBy]);
      return this.toDto(updated, user, false);
    });
  }

  /** Retrait de sa propre demande, avant décision */
  async cancel(employmentId: string, id: string): Promise<BankAccount> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employment = await this.profiles.employmentFor(tx, employmentId, MANAGE);
      const row = await this.pendingFor(tx, employmentId, id);
      if (row.requestedBy !== actor.userId) {
        throw new ForbiddenError('Only the author of a request can withdraw it.');
      }
      const updated = await tx.employeeBankAccount.update({
        where: { id },
        data: { status: 'CANCELLED', decidedBy: actor.userId, decidedAt: new Date() },
      });
      await this.audit(tx, 'payroll.bank_account_cancelled', employment.employeeId, {
        employmentId,
        bankAccountId: id,
      });
      const user = await this.users(tx, [updated.requestedBy]);
      return this.toDto(updated, user, false);
    });
  }

  /** Comptes VALIDÉS des contrats (déchiffrés) et contrats ayant une demande en attente */
  async forTransfers(
    tx: TenantTransaction,
    employmentIds: string[],
  ): Promise<{ active: Map<string, ActiveBankAccount>; pending: Set<string> }> {
    const rows = await tx.employeeBankAccount.findMany({
      where: { employmentId: { in: employmentIds }, status: { in: ['ACTIVE', 'PENDING'] } },
    });
    const active = new Map<string, ActiveBankAccount>();
    const pending = new Set<string>();
    for (const row of rows) {
      if (row.status === 'PENDING') {
        pending.add(row.employmentId);
        continue;
      }
      const { identifier, bic } = await this.decrypt(tx, row);
      active.set(row.employmentId, {
        scheme: row.scheme,
        identifier,
        bic,
        holderName: row.holderName,
        bankName: row.bankName,
      });
    }
    return { active, pending };
  }
}
