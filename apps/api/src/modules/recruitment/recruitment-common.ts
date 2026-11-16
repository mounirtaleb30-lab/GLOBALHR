import {
  DEFAULT_PIPELINE,
  DEFAULT_SCORECARD,
  ErrorCode,
  type PipelineStage,
  type RecruitmentRule,
  type RecruitmentSettings,
  type ScorecardCriterion,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { DomainError } from '../../core/errors/domain-error.js';

export const recruitmentViolation = (rule: RecruitmentRule, message: string, status = 422) =>
  new DomainError(ErrorCode.RECRUITMENT_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

export const MANAGE = 'recruitment.process:manage' as const;
export const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const utcToday = () => toDay(new Date().toISOString().slice(0, 10));
export const addMonths = (d: Date, months: number) => {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + months);
  return toDay(isoDay(r));
};
export const canManage = () => currentTenantActor().capabilities.has(MANAGE);
export const stagesOf = (v: Prisma.JsonValue) => v as unknown as PipelineStage[];
export const scorecardOf = (v: Prisma.JsonValue) => v as unknown as ScorecardCriterion[];

export async function readSettings(tx: TenantTransaction): Promise<RecruitmentSettings> {
  const tenantId = RequestContext.get()?.tenantId ?? currentTenantActor().tenantId;
  const row = await tx.recruitmentSettings.findUnique({ where: { tenantId } });
  return {
    stages: row ? stagesOf(row.stages) : DEFAULT_PIPELINE,
    scorecard: row ? scorecardOf(row.scorecard) : DEFAULT_SCORECARD,
    retentionMonths: row?.retentionMonths ?? 24,
    careersEnabled: row?.careersEnabled ?? false,
    careersIntro: (row?.careersIntro as Record<string, string> | null) ?? null,
    notifyCandidates: row?.notifyCandidates ?? true,
  };
}

/** Référence lisible (REQ-2026-0001, OFF-2026-0001) : numéro suivant de l'année */
export async function nextReference(tx: TenantTransaction, prefix: 'REQ' | 'OFF'): Promise<string> {
  const year = new Date().getUTCFullYear();
  const like = `${prefix}-${year}-`;
  const rows =
    prefix === 'REQ'
      ? await tx.jobRequisition.findMany({
          where: { reference: { startsWith: like } },
          select: { reference: true },
        })
      : await tx.jobOpening.findMany({
          where: { reference: { startsWith: like } },
          select: { reference: true },
        });
  const max = rows.reduce((m, r) => Math.max(m, Number(r.reference.slice(like.length)) || 0), 0);
  return `${like}${String(max + 1).padStart(4, '0')}`;
}

export const conflictOn = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export function audit(
  tx: TenantTransaction,
  action: string,
  entity: { type: string; id: string },
  after: unknown,
) {
  return recordUserAudit(tx, currentTenantActor().tenantId, {
    module: 'recruitment',
    action,
    entityType: entity.type,
    entityId: entity.id,
    after,
  });
}

export const candidateName = (c: { firstName: string; lastName: string }) =>
  `${c.firstName} ${c.lastName}`;
