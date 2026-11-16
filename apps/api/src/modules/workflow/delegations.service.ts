import { type CreateDelegation, type DelegationDto, ErrorCode } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';

type Row = Prisma.DelegationGetPayload<{
  include: {
    fromUser: { select: { id: true; displayName: true } };
    toUser: { select: { id: true; displayName: true } };
  };
}>;

const include = {
  fromUser: { select: { id: true, displayName: true } },
  toUser: { select: { id: true, displayName: true } },
} as const;

function toDto(d: Row): DelegationDto {
  const now = new Date();
  return {
    id: d.id,
    from: d.fromUser,
    to: d.toUser,
    startsAt: d.startsAt.toISOString(),
    endsAt: d.endsAt.toISOString(),
    reason: d.reason,
    revokedAt: d.revokedAt?.toISOString() ?? null,
    status: d.revokedAt
      ? 'REVOKED'
      : d.startsAt > now
        ? 'UPCOMING'
        : d.endsAt <= now
          ? 'ENDED'
          : 'ACTIVE',
  };
}

/**
 * Délégations (T3-11, ADR-054) : un utilisateur absent confie le traitement de ses tâches de
 * validation à un autre, pour une période. L'administrateur (iam.delegation:manage) peut en
 * créer pour un absent, mais jamais à son propre profit.
 */
@Injectable()
export class DelegationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
  ) {}

  /** Le délégataire est prévenu (ADR-066) ; jamais l'auteur de l'action */
  private notify(
    tx: TenantTransaction,
    d: Row,
    eventType: 'delegation.received' | 'delegation.revoked',
  ) {
    return this.notifications.notify(tx, {
      eventType,
      recipients: [d.toUserId],
      exclude: [currentTenantActor().userId],
      values: {
        delegatorName: d.fromUser.displayName,
        startDate: { date: d.startsAt.toISOString() },
        endDate: { date: d.endsAt.toISOString() },
        reason: d.reason,
      },
      link: '/app/tasks',
      entity: { type: 'delegation', id: d.id },
      dedupKey: `${eventType}:${d.id}`,
    });
  }

  private async audit(tx: TenantTransaction, action: string, d: Row) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'workflow',
      action,
      entityType: 'delegation',
      entityId: d.id,
      after: {
        fromUserId: d.fromUserId,
        toUserId: d.toUserId,
        startsAt: d.startsAt,
        endsAt: d.endsAt,
      },
    });
  }

  /**
   * Délégataires possibles : comptes ACTIFS dont le nom contient la recherche (2 caractères
   * au moins, 20 résultats, nom seulement — pas d'annuaire complet ni d'e-mail exposés).
   */
  async candidates(q: string): Promise<{ id: string; displayName: string }[]> {
    const actor = currentTenantActor();
    return this.db.run((tx) =>
      tx.user.findMany({
        where: {
          status: 'ACTIVE',
          id: { not: actor.userId },
          displayName: { contains: q, mode: 'insensitive' },
        },
        orderBy: { displayName: 'asc' },
        take: 20,
        select: { id: true, displayName: true },
      }),
    );
  }

  /** Délégations données et reçues par l'utilisateur ; toutes avec iam.delegation:manage */
  async list(all: boolean): Promise<DelegationDto[]> {
    const actor = currentTenantActor();
    if (all && !actor.capabilities.has('iam.delegation:manage')) throw new ForbiddenError();
    return this.db.run(async (tx) =>
      (
        await tx.delegation.findMany({
          where: all ? {} : { OR: [{ fromUserId: actor.userId }, { toUserId: actor.userId }] },
          orderBy: [{ startsAt: 'desc' }],
          take: 200,
          include,
        })
      ).map(toDto),
    );
  }

  async create(input: CreateDelegation): Promise<DelegationDto> {
    const actor = currentTenantActor();
    const fromUserId = input.fromUserId ?? actor.userId;
    if (fromUserId !== actor.userId) {
      if (!actor.capabilities.has('iam.delegation:manage')) throw new ForbiddenError();
      // Se faire déléguer les validations d'autrui serait une escalade
      if (input.toUserId === actor.userId) {
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'You cannot delegate someone else’s approvals to yourself.',
        );
      }
    }
    if (input.toUserId === fromUserId) {
      throw new DomainError(
        ErrorCode.VALIDATION_FAILED,
        400,
        'A delegation must be given to someone else.',
        [
          {
            path: 'toUserId',
            code: 'invalid',
            message: 'A delegation must be given to someone else.',
          },
        ],
      );
    }
    if (new Date(input.endsAt) <= new Date()) {
      throw new DomainError(
        ErrorCode.VALIDATION_FAILED,
        400,
        'The delegation would already be over.',
        [{ path: 'endsAt', code: 'too_small', message: 'The delegation would already be over.' }],
      );
    }
    return this.db.run(async (tx) => {
      const users = await tx.user.findMany({
        where: { id: { in: [fromUserId, input.toUserId] } },
        select: { id: true, status: true },
      });
      const to = users.find((u) => u.id === input.toUserId);
      if (!users.find((u) => u.id === fromUserId) || !to)
        throw new ResourceNotFoundError('Unknown user.');
      if (to.status !== 'ACTIVE') {
        throw new DomainError(
          ErrorCode.INVALID_STATE_TRANSITION,
          422,
          'The delegate account is not active.',
        );
      }
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      // Une seule délégation à la fois par délégant (contrainte d'exclusion en base en dernier
      // rempart, en cas de création concurrente)
      const overlapping = await tx.delegation.count({
        where: { fromUserId, revokedAt: null, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
      });
      if (overlapping) throw new ConflictError('A delegation already covers part of this period.');
      const d = await tx.delegation.create({
        data: {
          tenantId: actor.tenantId,
          fromUserId,
          toUserId: input.toUserId,
          startsAt,
          endsAt,
          reason: input.reason ?? null,
          createdBy: actor.userId,
        },
        include,
      });
      await this.audit(tx, 'delegation.created', d);
      await this.notify(tx, d, 'delegation.received');
      return toDto(d);
    });
  }

  /** Révocation : par le délégant, le délégataire, ou un gestionnaire des délégations */
  async revoke(id: string): Promise<DelegationDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const d = await tx.delegation.findUnique({ where: { id }, include });
      if (!d) throw new ResourceNotFoundError();
      const party = d.fromUserId === actor.userId || d.toUserId === actor.userId;
      if (!party && !actor.capabilities.has('iam.delegation:manage'))
        throw new ResourceNotFoundError();
      if (d.revokedAt) return toDto(d);
      const updated = await tx.delegation.update({
        where: { id },
        data: { revokedAt: new Date() },
        include,
      });
      await this.audit(tx, 'delegation.revoked', updated);
      await this.notify(tx, updated, 'delegation.revoked');
      return toDto(updated);
    });
  }
}
