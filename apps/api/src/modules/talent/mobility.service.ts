import {
  type MobilityWish,
  type mobilityWishInputSchema,
  type updateMobilityWishSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment, primaryEmploymentOfUser } from '../workflow/index.js';
import {
  audit,
  employmentSelect,
  labelsOf,
  talentViolation,
  toPerson,
  utcToday,
} from './talent-common.js';

const READ = 'talent.profile:read' as const;
const include = {
  employment: { select: employmentSelect() },
  job: { select: { id: true, code: true, labels: true } },
} as const;
type Row = Prisma.MobilityWishGetPayload<{ include: typeof include }>;

/**
 * Souhaits de mobilité (ADR-070) : exprimés par le collaborateur lui-même, visibles de son
 * manager et des RH (`talent.profile:read` sur la personne), qui peuvent y ajouter leur avis.
 */
@Injectable()
export class MobilityService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
  ) {}

  private async toWishes(tx: TenantTransaction, rows: Row[]): Promise<MobilityWish[]> {
    const actor = currentTenantActor();
    const readable = await accessibleAmong(
      tx,
      READ,
      rows.map((r) => r.employment.employee.id),
    );
    return rows.map((w) => {
      const own = w.employment.employee.userId === actor.userId;
      return {
        id: w.id,
        person: toPerson(w.employment),
        type: w.type,
        job: w.job ? { id: w.job.id, code: w.job.code, labels: labelsOf(w.job.labels) } : null,
        targetText: w.targetText,
        location: w.location,
        horizon: w.horizon,
        comment: w.comment,
        status: w.status,
        managerComment: w.managerComment,
        createdAt: w.createdAt.toISOString(),
        updatedAt: w.updatedAt.toISOString(),
        canEdit: own && w.status === 'ACTIVE',
        canComment: !own && w.status === 'ACTIVE' && readable.has(w.employment.employee.id),
      };
    });
  }

  /** Souhaits d'un collaborateur (vue 360°) */
  async wishesOf(tx: TenantTransaction, employmentIds: string[], activeOnly: boolean) {
    return this.toWishes(
      tx,
      await tx.mobilityWish.findMany({
        where: { employmentId: { in: employmentIds }, ...(activeOnly && { status: 'ACTIVE' }) },
        include,
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  private async load(tx: TenantTransaction, id: string) {
    const w = await tx.mobilityWish.findUnique({ where: { id }, include });
    if (!w) throw new ResourceNotFoundError();
    return w;
  }

  private async own(tx: TenantTransaction, id: string) {
    const w = await this.load(tx, id);
    if (w.employment.employee.userId !== currentTenantActor().userId) {
      // Une personne habilitée la voit, mais seul son auteur la modifie
      if ((await accessibleAmong(tx, READ, [w.employment.employee.id])).size)
        throw talentViolation('NOT_OWNER', 'Only the employee changes their wish.', 403);
      throw new ResourceNotFoundError();
    }
    if (w.status !== 'ACTIVE')
      throw talentViolation('WISH_WITHDRAWN', 'This wish was withdrawn.', 409);
    return w;
  }

  mine(): Promise<MobilityWish[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) =>
      this.toWishes(
        tx,
        await tx.mobilityWish.findMany({
          where: { employment: { employee: { userId: actor.userId } } },
          include,
          orderBy: { createdAt: 'desc' },
        }),
      ),
    );
  }

  /** Souhaits actifs des personnes de mon périmètre (manager, RH) */
  list(): Promise<MobilityWish[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const where = actor.capabilities.has(READ) ? await employeeWhere(tx, READ) : null;
      if (!where) return [];
      const rows = await tx.mobilityWish.findMany({
        where: {
          status: 'ACTIVE',
          employment: { employee: { AND: [where, { NOT: { userId: actor.userId } }] } },
        },
        include,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return this.toWishes(tx, rows);
    });
  }

  private async checkJob(tx: TenantTransaction, jobId: string | null | undefined) {
    if (jobId && !(await tx.job.findUnique({ where: { id: jobId }, select: { id: true } })))
      throw new ResourceNotFoundError('Unknown job.');
  }

  create(input: z.output<typeof mobilityWishInputSchema>): Promise<MobilityWish> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employmentId = await primaryEmploymentOfUser(tx, actor.userId, utcToday());
      if (!employmentId)
        throw talentViolation(
          'NO_EMPLOYEE_RECORD',
          'Your account is not linked to an employee record.',
        );
      await this.checkJob(tx, input.jobId);
      const w = await tx.mobilityWish.create({
        data: {
          tenantId: actor.tenantId,
          employmentId,
          type: input.type,
          jobId: input.jobId,
          targetText: input.targetText,
          location: input.location,
          horizon: input.horizon,
          comment: input.comment,
          createdBy: actor.userId,
        },
        include,
      });
      const manager = (await managersOfEmployment(tx, employmentId, 1, utcToday()))[0] ?? null;
      await this.notifications.notify(tx, {
        eventType: 'talent.mobility_wish',
        recipients: [manager],
        exclude: [actor.userId],
        values: { employeeName: toPerson(w.employment).displayName, horizon: input.horizon },
        link: `/app/talent/employees/${w.employment.employee.id}`,
        entity: { type: 'mobility_wish', id: w.id },
        dedupKey: `talent.mobility_wish:${w.id}`,
      });
      await audit(
        tx,
        'talent.mobility_wish_created',
        { type: 'mobility_wish', id: w.id },
        {
          type: input.type,
          horizon: input.horizon,
        },
      );
      return (await this.toWishes(tx, [w]))[0]!;
    });
  }

  update(id: string, input: z.output<typeof updateMobilityWishSchema>): Promise<MobilityWish> {
    return this.db.run(async (tx) => {
      await this.own(tx, id);
      await this.checkJob(tx, input.jobId);
      const w = await tx.mobilityWish.update({ where: { id }, data: input, include });
      await audit(tx, 'talent.mobility_wish_updated', { type: 'mobility_wish', id }, input);
      return (await this.toWishes(tx, [w]))[0]!;
    });
  }

  withdraw(id: string): Promise<MobilityWish> {
    return this.db.run(async (tx) => {
      await this.own(tx, id);
      const w = await tx.mobilityWish.update({
        where: { id },
        data: { status: 'WITHDRAWN', withdrawnAt: new Date() },
        include,
      });
      await audit(tx, 'talent.mobility_wish_withdrawn', { type: 'mobility_wish', id }, {});
      return (await this.toWishes(tx, [w]))[0]!;
    });
  }

  /** Avis du manager ou des RH (jamais sur son propre souhait) */
  comment(id: string, comment: string): Promise<MobilityWish> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const w = await this.load(tx, id);
      const employeeId = w.employment.employee.id;
      if (!(await accessibleAmong(tx, READ, [employeeId])).has(employeeId))
        throw new ResourceNotFoundError();
      if (w.employment.employee.userId === actor.userId)
        throw talentViolation('NOT_OWNER', 'You cannot give an opinion on your own wish.', 403);
      if (w.status !== 'ACTIVE')
        throw talentViolation('WISH_WITHDRAWN', 'This wish was withdrawn.', 409);
      const updated = await tx.mobilityWish.update({
        where: { id },
        data: { managerComment: comment, managerCommentBy: actor.userId },
        include,
      });
      await audit(tx, 'talent.mobility_wish_commented', { type: 'mobility_wish', id }, {});
      return (await this.toWishes(tx, [updated]))[0]!;
    });
  }
}
