import {
  DEFAULT_PIPELINE,
  type RecruitmentSettings,
  type RecruitmentStats,
  funnel,
  type updateRecruitmentSettingsSchema,
} from '@ghr/contracts';
import { Prisma } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError } from '../../core/errors/domain-error.js';
import {
  MANAGE,
  addMonths,
  audit,
  isoDay,
  readSettings,
  toDay,
  utcToday,
} from './recruitment-common.js';

const SETTINGS = 'recruitment.settings:manage' as const;
const READ = 'recruitment.requisition:read' as const;
const CREATE = 'recruitment.requisition:create' as const;

/** Paramètres du recrutement et indicateurs (ADR-072) */
@Injectable()
export class RecruitmentSettingsService {
  constructor(private readonly db: TenantDatabase) {}

  /** Lisibles par les recruteurs (pipeline, grille) et les gestionnaires du paramétrage */
  get(): Promise<RecruitmentSettings> {
    const actor = currentTenantActor();
    if (!actor.capabilities.has(SETTINGS) && !actor.capabilities.has(MANAGE))
      throw new ForbiddenError();
    return this.db.run((tx) => readSettings(tx));
  }

  /** Les offres existantes gardent leur pipeline et leur grille (copiés à leur création) */
  update(input: z.output<typeof updateRecruitmentSettingsSchema>): Promise<RecruitmentSettings> {
    const actor = currentTenantActor();
    if (!actor.capabilities.has(SETTINGS)) throw new ForbiddenError();
    return this.db.run(async (tx) => {
      const before = await readSettings(tx);
      const next = { ...before, ...input };
      const data = {
        stages: next.stages as unknown as Prisma.InputJsonValue,
        scorecard: next.scorecard as unknown as Prisma.InputJsonValue,
        retentionMonths: next.retentionMonths,
        careersEnabled: next.careersEnabled,
        careersIntro:
          next.careersIntro === null ? Prisma.DbNull : (next.careersIntro as Prisma.InputJsonValue),
        notifyCandidates: next.notifyCandidates,
        updatedBy: actor.userId,
      };
      await tx.recruitmentSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, ...data },
        update: data,
      });
      await audit(
        tx,
        'recruitment.settings_updated',
        { type: 'recruitment_settings', id: actor.tenantId },
        input,
      );
      return readSettings(tx);
    });
  }

  /** Types de contrat actifs (demandes et propositions), sans droit sur les dossiers */
  contractTypes(): Promise<{ id: string; code: string; labels: Record<string, string> }[]> {
    const actor = currentTenantActor();
    if (!actor.capabilities.has(CREATE) && !actor.capabilities.has(MANAGE))
      throw new ForbiddenError();
    return this.db.run(async (tx) =>
      (
        await tx.contractType.findMany({
          where: { isActive: true },
          select: { id: true, code: true, labels: true },
          orderBy: { code: 'asc' },
        })
      ).map((c) => ({ ...c, labels: c.labels as Record<string, string> })),
    );
  }

  /** Utilisateurs actifs (intervenants, coopteurs) : nom affiché seulement, recruteurs */
  users(q?: string): Promise<{ id: string; displayName: string }[]> {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
    return this.db.run((tx) =>
      tx.user.findMany({
        where: {
          status: 'ACTIVE',
          ...(q && { displayName: { contains: q, mode: 'insensitive' as const } }),
        },
        select: { id: true, displayName: true },
        orderBy: { displayName: 'asc' },
        take: 50,
      }),
    );
  }

  /** Indicateurs sur une période (par défaut : les 12 derniers mois) */
  stats(query: { from?: string | undefined; to?: string | undefined }): Promise<RecruitmentStats> {
    const actor = currentTenantActor();
    if (!actor.capabilities.has(READ) && !actor.capabilities.has(MANAGE))
      throw new ForbiddenError();
    const to = query.to ?? isoDay(utcToday());
    const from = query.from ?? isoDay(addMonths(toDay(to), -12));
    const range = { gte: toDay(from), lt: new Date(toDay(to).getTime() + 86_400_000) };
    return this.db.run(async (tx) => {
      const settings = await readSettings(tx);
      const [openRequisitions, publishedOpenings, applications, hiredRows, rejected] =
        await Promise.all([
          tx.jobRequisition.count({ where: { status: 'APPROVED' } }),
          tx.jobOpening.count({ where: { status: 'PUBLISHED' } }),
          tx.jobApplication.findMany({
            where: { appliedAt: range },
            select: { source: true, furthestStage: true },
          }),
          tx.jobApplication.findMany({
            where: { status: 'HIRED', hiredAt: range },
            select: {
              opening: { select: { requisition: { select: { decidedAt: true } } } },
              offers: { where: { status: 'ACCEPTED' }, select: { respondedAt: true }, take: 1 },
            },
          }),
          tx.jobApplication.count({ where: { status: 'REJECTED', rejectedAt: range } }),
        ]);
      const bySource: Record<string, number> = {};
      for (const a of applications) bySource[a.source] = (bySource[a.source] ?? 0) + 1;
      const delays = hiredRows.flatMap((h) => {
        const approved = h.opening.requisition.decidedAt;
        const accepted = h.offers[0]?.respondedAt;
        return approved && accepted ? [(accepted.getTime() - approved.getTime()) / 86_400_000] : [];
      });
      const stages = settings.stages.length ? settings.stages : DEFAULT_PIPELINE;
      const reached = funnel(
        stages,
        applications.map((a) => a.furthestStage),
      );
      return {
        from,
        to,
        openRequisitions,
        publishedOpenings,
        applications: applications.length,
        hires: hiredRows.length,
        averageDaysToHire: delays.length
          ? Math.round((delays.reduce((x, y) => x + y, 0) / delays.length) * 10) / 10
          : null,
        bySource,
        funnel: stages.map((s, i) => ({ code: s.code, labels: s.labels, reached: reached[i]! })),
        rejected,
      };
    });
  }
}
