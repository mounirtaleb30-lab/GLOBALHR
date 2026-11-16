import {
  ErrorCode,
  type TalentPerson,
  type TalentPlacement,
  type TalentRule,
  nineBox,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';

export const talentViolation = (rule: TalentRule, message: string, status = 422) =>
  new DomainError(ErrorCode.TALENT_VIOLATION, status, message, [{ path: '', code: rule, message }]);

export const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const utcToday = () => toDay(new Date().toISOString().slice(0, 10));

/** Version en vigueur d'une table datée (validFrom ≤ jour < validTo) */
export const currentAt = (day: Date) => ({
  validFrom: { lte: day },
  OR: [{ validTo: null }, { validTo: { gt: day } }],
});

const namesAt = (day: Date) => ({
  where: { OR: [{ validTo: null }, { validTo: { gt: day } }] },
  orderBy: { validFrom: 'asc' as const },
  take: 1,
  select: { firstName: true, lastName: true, preferredName: true },
});
export const displayName = (
  p: { firstName: string; lastName: string; preferredName: string | null } | undefined,
) => (p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—');

/** Sélection d'un contrat pour l'afficher (nom du jour, matricule, société) */
export const employmentSelect = () =>
  ({
    id: true,
    employeeNumber: true,
    terminationDate: true,
    companyId: true,
    company: { select: { code: true } },
    employee: { select: { id: true, userId: true, personalInfo: namesAt(utcToday()) } },
  }) as const;
export type EmploymentRow = Prisma.EmploymentGetPayload<{
  select: ReturnType<typeof employmentSelect>;
}>;

export const toPerson = (e: EmploymentRow): TalentPerson => ({
  employeeId: e.employee.id,
  employmentId: e.id,
  displayName: displayName(e.employee.personalInfo[0]),
  employeeNumber: e.employeeNumber,
  companyCode: e.company.code,
});

export const isActiveEmployment = (e: { terminationDate: Date | null }) =>
  !e.terminationDate || e.terminationDate > utcToday();

/** Emploi et unité en vigueur aujourd'hui, par contrat */
export async function currentPlacementLabels(tx: TenantTransaction, employmentIds: string[]) {
  const day = utcToday();
  const rows = employmentIds.length
    ? await tx.employeeAssignment.findMany({
        where: { employmentId: { in: employmentIds }, ...currentAt(day) },
        select: {
          employmentId: true,
          jobId: true,
          orgUnitId: true,
          job: { select: { labels: true } },
          orgUnit: {
            select: { versions: { where: currentAt(day), take: 1, select: { labels: true } } },
          },
        },
      })
    : [];
  return new Map(
    rows.map((r) => [
      r.employmentId,
      {
        jobId: r.jobId,
        orgUnitId: r.orgUnitId,
        jobLabels: r.job ? labelsOf(r.job.labels) : null,
        orgUnitLabels: r.orgUnit?.versions[0] ? labelsOf(r.orgUnit.versions[0].labels) : null,
      },
    ]),
  );
}

/**
 * Positionnement retenu (dernière revue des talents CLOSE) par contrat ; l'historique
 * complet est rendu par `placementHistory`.
 */
export async function latestPlacements(
  tx: TenantTransaction,
  employmentIds: string[],
): Promise<Map<string, TalentPlacement>> {
  const out = new Map<string, TalentPlacement>();
  for (const [id, history] of await placementHistory(tx, employmentIds)) {
    if (history[0]) out.set(id, history[0]);
  }
  return out;
}

export async function placementHistory(
  tx: TenantTransaction,
  employmentIds: string[],
): Promise<Map<string, TalentPlacement[]>> {
  const out = new Map<string, TalentPlacement[]>();
  if (!employmentIds.length) return out;
  const rows = await tx.talentAssessment.findMany({
    where: {
      employmentId: { in: employmentIds },
      status: 'CALIBRATED',
      session: { status: 'CLOSED' },
    },
    select: {
      employmentId: true,
      finalPerformance: true,
      finalPotential: true,
      flightRisk: true,
      departureImpact: true,
      session: { select: { name: true, year: true, closedAt: true } },
    },
    orderBy: [{ session: { closedAt: 'desc' } }],
  });
  for (const r of rows) {
    const list = out.get(r.employmentId) ?? [];
    list.push({
      box: nineBox(r.finalPerformance!, r.finalPotential!),
      performance: r.finalPerformance as 1 | 2 | 3,
      potential: r.finalPotential as 1 | 2 | 3,
      flightRisk: r.flightRisk,
      departureImpact: r.departureImpact,
      sessionName: r.session.name,
      year: r.session.year,
    });
    out.set(r.employmentId, list);
  }
  return out;
}

export function audit(
  tx: TenantTransaction,
  action: string,
  entity: { type: string; id: string },
  after: unknown,
) {
  return recordUserAudit(tx, currentTenantActor().tenantId, {
    module: 'talent',
    action,
    entityType: entity.type,
    entityId: entity.id,
    after,
  });
}

/** Contrat existant ; inactif refusé si `active` */
export async function loadEmployment(tx: TenantTransaction, id: string, active = true) {
  const e = await tx.employment.findUnique({ where: { id }, select: employmentSelect() });
  if (!e) throw talentViolation('EMPLOYMENT_INACTIVE', 'Unknown employment.', 404);
  if (active && !isActiveEmployment(e))
    throw talentViolation('EMPLOYMENT_INACTIVE', 'This employment has ended.');
  return e;
}
