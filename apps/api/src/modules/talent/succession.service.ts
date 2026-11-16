import {
  type Position,
  type PositionDetail,
  type PoolDetail,
  type TalentPool,
  isHighPotential,
  type poolInputSchema,
  type poolMemberInputSchema,
  positionRisk,
  type positionInputSchema,
  type successorInputSchema,
  type updatePoolSchema,
  type updatePositionSchema,
  type updateSuccessorSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ConflictError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  audit,
  currentAt,
  employmentSelect,
  isActiveEmployment,
  labelsOf,
  latestPlacements,
  loadEmployment,
  talentViolation,
  toPerson,
  utcToday,
} from './talent-common.js';

const positionInclude = {
  company: { select: { id: true, code: true, legalName: true, tradeName: true } },
  job: { select: { id: true, code: true, labels: true } },
  orgUnit: {
    select: {
      id: true,
      versions: { where: currentAt(utcToday()), take: 1, select: { labels: true } },
    },
  },
  incumbent: { select: employmentSelect() },
  successors: {
    include: { employment: { select: employmentSelect() } },
    orderBy: [{ rank: 'asc' as const }, { createdAt: 'asc' as const }],
  },
};
type PositionRow = Prisma.PositionGetPayload<{ include: typeof positionInclude }>;

const conflict = (e: unknown, message: string): never => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
    throw new ConflictError(message);
  throw e;
};

/**
 * Postes nominatifs, postes clés et plans de succession ; viviers de talents (ADR-070).
 * Permission `talent.succession:manage` (tout le client). Le risque d'un poste combine la
 * vacance, le risque de départ du titulaire (dernière revue close) et la profondeur du vivier.
 */
@Injectable()
export class SuccessionService {
  constructor(private readonly db: TenantDatabase) {}

  private async toPositions(tx: TenantTransaction, rows: PositionRow[]): Promise<PositionDetail[]> {
    const placements = await latestPlacements(tx, [
      ...rows.flatMap((p) => (p.incumbentEmploymentId ? [p.incumbentEmploymentId] : [])),
      ...rows.flatMap((p) => p.successors.map((s) => s.employmentId)),
    ]);
    return rows.map((p) => {
      const incumbent =
        p.incumbent && isActiveEmployment(p.incumbent)
          ? { ...toPerson(p.incumbent), placement: placements.get(p.incumbent.id) ?? null }
          : null;
      const successors = p.successors
        .filter((s) => isActiveEmployment(s.employment))
        .map((s) => ({
          id: s.id,
          person: toPerson(s.employment),
          readiness: s.readiness,
          rank: s.rank,
          notes: s.notes,
          placement: placements.get(s.employmentId) ?? null,
        }));
      const readyNow = successors.filter((s) => s.readiness === 'NOW').length;
      return {
        id: p.id,
        code: p.code,
        labels: labelsOf(p.labels),
        company: {
          id: p.company.id,
          code: p.company.code,
          name: p.company.tradeName ?? p.company.legalName,
        },
        job: p.job ? { id: p.job.id, code: p.job.code, labels: labelsOf(p.job.labels) } : null,
        orgUnit: p.orgUnit
          ? { id: p.orgUnit.id, labels: labelsOf(p.orgUnit.versions[0]?.labels ?? { fr: '—' }) }
          : null,
        incumbent,
        isKey: p.isKey,
        keyReason: p.keyReason,
        status: p.status,
        successorCount: successors.length,
        readyNow,
        risk: positionRisk({
          vacant: !incumbent,
          flightRisk: incumbent?.placement?.flightRisk ?? null,
          readyNow,
          readySoon: successors.filter((s) => s.readiness === 'ONE_TWO_YEARS').length,
        }),
        successors,
        suggestedIncumbents: [],
      };
    });
  }

  positions(query: { companyId?: string; keyOnly?: boolean }): Promise<Position[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.position.findMany({
        where: {
          ...(query.companyId && { companyId: query.companyId }),
          ...(query.keyOnly && { isKey: true, status: 'ACTIVE' }),
        },
        include: positionInclude,
        orderBy: { code: 'asc' },
        take: 1000,
      });
      return (await this.toPositions(tx, rows)).map(
        ({ successors: _s, suggestedIncumbents: _i, ...p }) => p,
      );
    });
  }

  private async loadPosition(tx: TenantTransaction, id: string) {
    const p = await tx.position.findUnique({ where: { id }, include: positionInclude });
    if (!p) throw new ResourceNotFoundError();
    return p;
  }

  private async detail(tx: TenantTransaction, id: string): Promise<PositionDetail> {
    const p = await this.loadPosition(tx, id);
    const [detail] = await this.toPositions(tx, [p]);
    // Titulaire suggéré : qui occupe aujourd'hui l'emploi dans l'unité (même société)
    const suggested =
      p.jobId && !p.incumbentEmploymentId
        ? await tx.employment.findMany({
            where: {
              companyId: p.companyId,
              OR: [{ terminationDate: null }, { terminationDate: { gt: utcToday() } }],
              assignments: {
                some: {
                  ...currentAt(utcToday()),
                  jobId: p.jobId,
                  ...(p.orgUnitId && { orgUnitId: p.orgUnitId }),
                },
              },
            },
            select: employmentSelect(),
            take: 20,
          })
        : [];
    return { ...detail!, suggestedIncumbents: suggested.map(toPerson) };
  }

  position(id: string): Promise<PositionDetail> {
    return this.db.run((tx) => this.detail(tx, id));
  }

  private async checkPosition(
    tx: TenantTransaction,
    p: {
      id?: string;
      companyId: string;
      jobId: string | null;
      orgUnitId: string | null;
      incumbentEmploymentId: string | null;
    },
  ) {
    const company = await tx.company.findUnique({
      where: { id: p.companyId },
      select: { id: true },
    });
    if (!company) throw new ResourceNotFoundError('Unknown company.');
    if (p.jobId && !(await tx.job.findUnique({ where: { id: p.jobId }, select: { id: true } })))
      throw new ResourceNotFoundError('Unknown job.');
    if (p.orgUnitId) {
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: p.orgUnitId },
        select: { companyId: true },
      });
      if (!unit) throw new ResourceNotFoundError('Unknown unit.');
      if (unit.companyId !== p.companyId)
        throw talentViolation('COMPANY_MISMATCH', 'The unit belongs to another company.');
    }
    if (p.incumbentEmploymentId) {
      const e = await loadEmployment(tx, p.incumbentEmploymentId);
      if (e.companyId !== p.companyId)
        throw talentViolation('COMPANY_MISMATCH', 'The holder works for another company.');
      const taken = await tx.position.findFirst({
        where: {
          incumbentEmploymentId: p.incumbentEmploymentId,
          status: 'ACTIVE',
          ...(p.id && { id: { not: p.id } }),
        },
        select: { code: true },
      });
      if (taken)
        throw talentViolation('INCUMBENT_TAKEN', `Already holder of position ${taken.code}.`, 409);
      if (
        p.id &&
        (await tx.successionCandidate.count({
          where: { positionId: p.id, employmentId: p.incumbentEmploymentId },
        }))
      )
        throw talentViolation(
          'INCUMBENT_IS_SUCCESSOR',
          'Remove this person from the successors first.',
        );
    }
  }

  createPosition(input: z.output<typeof positionInputSchema>): Promise<PositionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.checkPosition(tx, input);
      const p = await tx.position
        .create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            companyId: input.companyId,
            jobId: input.jobId,
            orgUnitId: input.orgUnitId,
            incumbentEmploymentId: input.incumbentEmploymentId,
            isKey: input.isKey,
            keyReason: input.keyReason,
            createdBy: actor.userId,
          },
        })
        .catch((e: unknown) => conflict(e, 'A position with this code already exists.'));
      await audit(
        tx,
        'talent.position_created',
        { type: 'position', id: p.id },
        {
          code: p.code,
          isKey: p.isKey,
        },
      );
      return this.detail(tx, p.id);
    });
  }

  updatePosition(
    id: string,
    input: z.output<typeof updatePositionSchema>,
  ): Promise<PositionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await this.loadPosition(tx, id);
      if (p.status === 'CLOSED' && input.status !== 'ACTIVE')
        throw talentViolation('POSITION_CLOSED', 'Reopen the position before changing it.', 409);
      const merged = {
        id,
        companyId: p.companyId,
        jobId: input.jobId === undefined ? p.jobId : input.jobId,
        orgUnitId: input.orgUnitId === undefined ? p.orgUnitId : input.orgUnitId,
        incumbentEmploymentId:
          input.incumbentEmploymentId === undefined
            ? p.incumbentEmploymentId
            : input.incumbentEmploymentId,
      };
      // Le titulaire d'un ancien poste n'est vérifié que s'il change ou si le poste rouvre
      if (
        input.incumbentEmploymentId !== undefined ||
        input.status === 'ACTIVE' ||
        input.jobId !== undefined ||
        input.orgUnitId !== undefined
      )
        await this.checkPosition(tx, merged);
      await tx.position.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          jobId: merged.jobId,
          orgUnitId: merged.orgUnitId,
          incumbentEmploymentId: merged.incumbentEmploymentId,
          ...(input.isKey !== undefined && { isKey: input.isKey }),
          ...(input.keyReason !== undefined && { keyReason: input.keyReason }),
          ...(input.status && { status: input.status }),
          updatedBy: actor.userId,
        },
      });
      await audit(tx, 'talent.position_updated', { type: 'position', id }, input);
      return this.detail(tx, id);
    });
  }

  addSuccessor(
    positionId: string,
    input: z.output<typeof successorInputSchema>,
  ): Promise<PositionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await this.loadPosition(tx, positionId);
      if (p.status !== 'ACTIVE')
        throw talentViolation('POSITION_CLOSED', 'This position is closed.', 409);
      await loadEmployment(tx, input.employmentId);
      if (p.incumbentEmploymentId === input.employmentId)
        throw talentViolation('INCUMBENT_IS_SUCCESSOR', 'The holder cannot succeed themselves.');
      const rank = (p.successors.at(-1)?.rank ?? 0) + 1;
      const s = await tx.successionCandidate
        .create({
          data: {
            tenantId: actor.tenantId,
            positionId,
            employmentId: input.employmentId,
            readiness: input.readiness,
            rank: Math.min(rank, 50),
            notes: input.notes,
            createdBy: actor.userId,
          },
        })
        .catch((e: unknown) => conflict(e, 'Already a successor for this position.'));
      await audit(
        tx,
        'talent.successor_added',
        { type: 'succession_candidate', id: s.id },
        {
          positionId,
          employmentId: input.employmentId,
          readiness: input.readiness,
        },
      );
      return this.detail(tx, positionId);
    });
  }

  updateSuccessor(
    positionId: string,
    successorId: string,
    input: z.output<typeof updateSuccessorSchema>,
  ): Promise<PositionDetail> {
    return this.db.run(async (tx) => {
      const s = await tx.successionCandidate.findFirst({ where: { id: successorId, positionId } });
      if (!s) throw new ResourceNotFoundError();
      await tx.successionCandidate.update({
        where: { id: successorId },
        data: {
          ...(input.readiness && { readiness: input.readiness }),
          ...(input.rank && { rank: input.rank }),
          ...(input.notes !== undefined && { notes: input.notes }),
        },
      });
      await audit(
        tx,
        'talent.successor_updated',
        { type: 'succession_candidate', id: successorId },
        input,
      );
      return this.detail(tx, positionId);
    });
  }

  removeSuccessor(positionId: string, successorId: string): Promise<PositionDetail> {
    return this.db.run(async (tx) => {
      const s = await tx.successionCandidate.findFirst({ where: { id: successorId, positionId } });
      if (!s) throw new ResourceNotFoundError();
      await tx.successionCandidate.delete({ where: { id: successorId } });
      await audit(
        tx,
        'talent.successor_removed',
        { type: 'succession_candidate', id: successorId },
        {
          positionId,
          employmentId: s.employmentId,
        },
      );
      return this.detail(tx, positionId);
    });
  }

  // ---- Viviers ---------------------------------------------------------------------------
  pools(): Promise<TalentPool[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.talentPool.findMany({
        include: { _count: { select: { members: { where: { removedAt: null } } } } },
        orderBy: { code: 'asc' },
      });
      return rows.map((p) => ({
        id: p.id,
        code: p.code,
        labels: labelsOf(p.labels),
        description: p.description,
        isActive: p.isActive,
        memberCount: p._count.members,
      }));
    });
  }

  private async poolDetail(tx: TenantTransaction, id: string): Promise<PoolDetail> {
    const p = await tx.talentPool.findUnique({
      where: { id },
      include: {
        members: {
          where: { removedAt: null },
          include: { employment: { select: employmentSelect() } },
          orderBy: { addedAt: 'asc' },
        },
      },
    });
    if (!p) throw new ResourceNotFoundError();
    const members = p.members.filter((m) => isActiveEmployment(m.employment));
    // Hauts potentiels de la dernière revue close de chacun, pas encore membres
    const closed = await tx.talentAssessment.findMany({
      where: { status: 'CALIBRATED', session: { status: 'CLOSED' } },
      select: { employmentId: true },
      distinct: ['employmentId'],
      take: 2000,
    });
    const candidates = closed
      .map((c) => c.employmentId)
      .filter((e) => !members.some((m) => m.employmentId === e));
    const placements = await latestPlacements(tx, [
      ...members.map((m) => m.employmentId),
      ...candidates,
    ]);
    const highs = candidates.filter((e) => isHighPotential(placements.get(e)?.box));
    const people = highs.length
      ? await tx.employment.findMany({ where: { id: { in: highs } }, select: employmentSelect() })
      : [];
    return {
      id: p.id,
      code: p.code,
      labels: labelsOf(p.labels),
      description: p.description,
      isActive: p.isActive,
      memberCount: members.length,
      members: members.map((m) => ({
        id: m.id,
        person: toPerson(m.employment),
        reason: m.reason,
        addedAt: m.addedAt.toISOString(),
        placement: placements.get(m.employmentId) ?? null,
      })),
      suggestions: people
        .filter(isActiveEmployment)
        .map((e) => ({ ...toPerson(e), placement: placements.get(e.id)! })),
    };
  }

  pool(id: string): Promise<PoolDetail> {
    return this.db.run((tx) => this.poolDetail(tx, id));
  }

  createPool(input: z.output<typeof poolInputSchema>): Promise<PoolDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await tx.talentPool
        .create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            description: input.description,
            isActive: input.isActive,
            createdBy: actor.userId,
          },
        })
        .catch((e: unknown) => conflict(e, 'A pool with this code already exists.'));
      await audit(tx, 'talent.pool_created', { type: 'talent_pool', id: p.id }, { code: p.code });
      return this.poolDetail(tx, p.id);
    });
  }

  updatePool(id: string, input: z.output<typeof updatePoolSchema>): Promise<PoolDetail> {
    return this.db.run(async (tx) => {
      if (!(await tx.talentPool.findUnique({ where: { id }, select: { id: true } })))
        throw new ResourceNotFoundError();
      await tx.talentPool.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
      });
      await audit(tx, 'talent.pool_updated', { type: 'talent_pool', id }, input);
      return this.poolDetail(tx, id);
    });
  }

  addMember(poolId: string, input: z.output<typeof poolMemberInputSchema>): Promise<PoolDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await tx.talentPool.findUnique({
        where: { id: poolId },
        select: { isActive: true },
      });
      if (!p) throw new ResourceNotFoundError();
      if (!p.isActive) throw talentViolation('POOL_INACTIVE', 'This pool is inactive.', 409);
      await loadEmployment(tx, input.employmentId);
      const m = await tx.talentPoolMember
        .create({
          data: {
            tenantId: actor.tenantId,
            poolId,
            employmentId: input.employmentId,
            reason: input.reason,
            addedBy: actor.userId,
          },
        })
        .catch((e: unknown) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
            throw talentViolation('ALREADY_MEMBER', 'Already a member of this pool.', 409);
          throw e;
        });
      await audit(
        tx,
        'talent.pool_member_added',
        { type: 'talent_pool_member', id: m.id },
        {
          poolId,
          employmentId: input.employmentId,
        },
      );
      return this.poolDetail(tx, poolId);
    });
  }

  removeMember(poolId: string, memberId: string): Promise<PoolDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const m = await tx.talentPoolMember.findFirst({
        where: { id: memberId, poolId, removedAt: null },
      });
      if (!m) throw new ResourceNotFoundError();
      await tx.talentPoolMember.update({
        where: { id: memberId },
        data: { removedAt: new Date(), removedBy: actor.userId },
      });
      await audit(
        tx,
        'talent.pool_member_removed',
        { type: 'talent_pool_member', id: memberId },
        {
          poolId,
        },
      );
      return this.poolDetail(tx, poolId);
    });
  }
}
