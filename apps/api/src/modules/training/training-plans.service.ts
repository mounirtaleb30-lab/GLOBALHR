import type {
  TrainingPlan,
  trainingPlanInputSchema,
  updateTrainingPlanSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  audit,
  companyAllowed,
  companyWhere,
  labelsOf,
  num,
  toDay,
  trainingViolation,
} from './training-common.js';

const PLAN = 'training.plan:manage' as const;

type Amounts = { planned: number; committed: number; actual: number };
const zero = (): Amounts => ({ planned: 0, committed: 0, actual: 0 });
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Plan de formation annuel d'une société (ADR-067) : budget saisi ; consommation CALCULÉE
 * (jamais ressaisie) — prévu (demandes approuvées non encore inscrites, coût estimé), engagé
 * (sessions planifiées ou confirmées de l'année), réalisé (sessions clôturées) ; par domaine.
 */
@Injectable()
export class TrainingPlansService {
  constructor(private readonly db: TenantDatabase) {}

  private async view(
    tx: TenantTransaction,
    plan: Prisma.TrainingPlanGetPayload<{ include: { company: true } }>,
  ): Promise<TrainingPlan> {
    const from = toDay(`${plan.year}-01-01`);
    const to = toDay(`${plan.year}-12-31`);
    const sessions = await tx.trainingSession.findMany({
      where: {
        companyId: plan.companyId,
        startDate: { gte: from, lte: to },
        status: { not: 'CANCELLED' },
      },
      include: {
        course: { select: { domainId: true, domain: { select: { labels: true } } } },
        participants: {
          where: { status: 'ATTENDED' },
          select: { employmentId: true, hoursAttended: true },
        },
      },
    });
    const requests = await tx.trainingRequest.findMany({
      where: { status: 'APPROVED', planYear: plan.year, employment: { companyId: plan.companyId } },
      include: { course: { select: { domainId: true, domain: { select: { labels: true } } } } },
    });
    const domains = new Map<string, Amounts & { labels: Record<string, string> }>();
    const bucket = (id: string | null, labels: Prisma.JsonValue | undefined) => {
      const key = id ?? '';
      const entry = domains.get(key) ?? { ...zero(), labels: labels ? labelsOf(labels) : {} };
      domains.set(key, entry);
      return entry;
    };
    const totals = zero();
    let hours = 0;
    const trainees = new Set<string>();
    for (const s of sessions) {
      const cost = Number(s.cost);
      const entry = bucket(s.course.domainId, s.course.domain?.labels);
      if (s.status === 'COMPLETED') {
        entry.actual += cost;
        totals.actual += cost;
        for (const p of s.participants) {
          hours += num(p.hoursAttended) ?? 0;
          trainees.add(p.employmentId);
        }
      } else {
        entry.committed += cost;
        totals.committed += cost;
      }
    }
    for (const r of requests) {
      const cost = num(r.estimatedCost) ?? 0;
      bucket(r.course?.domainId ?? null, r.course?.domain?.labels).planned += cost;
      totals.planned += cost;
    }
    const budget = Number(plan.budget);
    return {
      id: plan.id,
      companyId: plan.companyId,
      companyName: plan.company.tradeName ?? plan.company.legalName,
      currencyCode: plan.currencyCode,
      year: plan.year,
      budget,
      notes: plan.notes,
      totals: {
        planned: round(totals.planned),
        committed: round(totals.committed),
        actual: round(totals.actual),
        remaining: round(budget - totals.planned - totals.committed - totals.actual),
        hours: round(hours),
        trainees: trainees.size,
        sessions: sessions.length,
      },
      byDomain: [...domains.entries()].map(([id, d]) => ({
        domainId: id || null,
        labels: d.labels,
        planned: round(d.planned),
        committed: round(d.committed),
        actual: round(d.actual),
      })),
      approvedRequests: requests.length,
    };
  }

  async list(year?: number): Promise<TrainingPlan[]> {
    const where = companyWhere(PLAN);
    if (!where) return [];
    return this.db.run(async (tx) => {
      const plans = await tx.trainingPlan.findMany({
        where: { company: where, ...(year && { year }) },
        include: { company: true },
        orderBy: [{ year: 'desc' }, { company: { code: 'asc' } }],
      });
      const out: TrainingPlan[] = [];
      for (const p of plans) out.push(await this.view(tx, p));
      return out;
    });
  }

  private async load(tx: TenantTransaction, id: string) {
    const plan = await tx.trainingPlan.findUnique({ where: { id }, include: { company: true } });
    if (!plan || !companyAllowed(PLAN, plan.company)) throw new ResourceNotFoundError();
    return plan;
  }

  get(id: string): Promise<TrainingPlan> {
    return this.db.run(async (tx) => this.view(tx, await this.load(tx, id)));
  }

  create(input: z.output<typeof trainingPlanInputSchema>): Promise<TrainingPlan> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } });
      if (!company || !companyAllowed(PLAN, company)) throw new ResourceNotFoundError();
      try {
        const plan = await tx.trainingPlan.create({
          data: {
            tenantId: actor.tenantId,
            companyId: company.id,
            year: input.year,
            budget: input.budget,
            currencyCode: company.currencyCode,
            notes: input.notes,
            updatedBy: actor.userId,
          },
          include: { company: true },
        });
        await audit(
          tx,
          'training.plan_created',
          { type: 'training_plan', id: plan.id },
          {
            year: input.year,
            budget: input.budget,
          },
        );
        return this.view(tx, plan);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw trainingViolation('PLAN_EXISTS', 'A plan already exists for this year.', 409);
        }
        throw error;
      }
    });
  }

  update(id: string, input: z.output<typeof updateTrainingPlanSchema>): Promise<TrainingPlan> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const plan = await this.load(tx, id);
      const updated = await tx.trainingPlan.update({
        where: { id: plan.id },
        data: { ...input, updatedBy: actor.userId },
        include: { company: true },
      });
      await audit(
        tx,
        'training.plan_updated',
        { type: 'training_plan', id },
        {
          before: { budget: Number(plan.budget) },
          after: input,
        },
      );
      return this.view(tx, updated);
    });
  }
}
