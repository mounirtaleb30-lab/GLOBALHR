import type { TalentProfile } from '@ghr/contracts';
import { Injectable } from '@nestjs/common';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { MobilityService } from './mobility.service.js';
import {
  currentAt,
  displayName,
  isoDay,
  labelsOf,
  placementHistory,
  utcToday,
} from './talent-common.js';

const READ = 'talent.profile:read' as const;
const FEEDBACK = 'talent.feedback:manage' as const;
const REVIEWS = 'performance.review:read' as const;

/**
 * Vue 360° du collaborateur (ADR-070) : parcours, compétences, entretiens, formations,
 * mobilité et feedbacks ; les données confidentielles de la revue des talents (matrice,
 * risque de départ, successions, viviers) sont réservées à `talent.profile:read` et ne sont
 * JAMAIS montrées à la personne elle-même.
 */
@Injectable()
export class TalentProfileService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly mobility: MobilityService,
  ) {}

  profile(employeeId: string): Promise<TalentProfile> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: {
          id: true,
          userId: true,
          personalInfo: {
            where: { OR: [{ validTo: null }, { validTo: { gt: utcToday() } }] },
            orderBy: { validFrom: 'asc' },
            take: 1,
            select: { firstName: true, lastName: true, preferredName: true },
          },
          employments: {
            orderBy: [{ isPrimary: 'desc' }, { hireDate: 'asc' }],
            select: {
              id: true,
              employeeNumber: true,
              hireDate: true,
              terminationDate: true,
              isPrimary: true,
              company: { select: { code: true, legalName: true, tradeName: true } },
            },
          },
        },
      });
      if (!employee) throw new ResourceNotFoundError();
      const self = employee.userId === actor.userId;
      const [read, reviewsAllowed, feedbackManaged] = await Promise.all(
        [READ, REVIEWS, FEEDBACK].map(async (p) =>
          (await accessibleAmong(tx, p, [employeeId])).has(employeeId),
        ),
      );
      if (!self && !read) throw new ResourceNotFoundError();
      const confidential = read && !self;
      const employmentIds = employee.employments.map((e) => e.id);
      const modules = await this.capabilities.modules(actor.tenantId);
      const today = utcToday();

      const [assignments, skills, reviews, trainings, feedback] = await Promise.all([
        tx.employeeAssignment.findMany({
          where: { employmentId: { in: employmentIds } },
          orderBy: { validFrom: 'desc' },
          take: 100,
          select: {
            validFrom: true,
            validTo: true,
            employment: { select: { company: { select: { code: true } } } },
            job: { select: { labels: true } },
            orgUnit: {
              select: { versions: { where: currentAt(today), take: 1, select: { labels: true } } },
            },
          },
        }),
        modules.has('skill')
          ? tx.employeeSkill.findMany({
              where: { employeeId },
              select: {
                skillId: true,
                level: true,
                source: true,
                skill: { select: { labels: true } },
              },
              orderBy: { assessedOn: 'desc' },
            })
          : null,
        self || reviewsAllowed
          ? tx.review.findMany({
              where: {
                employmentId: { in: employmentIds },
                // La personne ne voit l'appréciation qu'une fois l'entretien terminé
                ...(self && !reviewsAllowed && { status: 'COMPLETED' }),
              },
              orderBy: { createdAt: 'desc' },
              take: 50,
              select: {
                id: true,
                status: true,
                overallRating: true,
                objectivesScore: true,
                completedAt: true,
                campaign: { select: { labels: true, year: true } },
              },
            })
          : [],
        tx.trainingParticipant.findMany({
          where: { employmentId: { in: employmentIds }, status: 'ATTENDED' },
          orderBy: { session: { endDate: 'desc' } },
          take: 50,
          select: {
            status: true,
            session: {
              select: { id: true, endDate: true, course: { select: { title: true } } },
            },
          },
        }),
        tx.feedbackRequest.findMany({
          where: {
            subjectEmploymentId: { in: employmentIds },
            ...(self ? { status: 'CLOSED' } : { status: { not: 'CANCELLED' } }),
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            status: true,
            closedAt: true,
            requestedBy: true,
            template: { select: { id: true, code: true, labels: true } },
            _count: { select: { respondents: { where: { status: 'SUBMITTED' } } } },
          },
        }),
      ]);

      let talent: TalentProfile['talent'] = null;
      if (confidential) {
        const history = await placementHistory(tx, employmentIds);
        const all = [...history.values()].flat();
        const [positions, successorFor, pools] = await Promise.all([
          tx.position.findMany({
            where: { incumbentEmploymentId: { in: employmentIds }, status: 'ACTIVE' },
            select: { id: true, code: true, labels: true, isKey: true },
          }),
          tx.successionCandidate.findMany({
            where: { employmentId: { in: employmentIds }, position: { status: 'ACTIVE' } },
            select: {
              readiness: true,
              position: { select: { id: true, code: true, labels: true } },
            },
          }),
          tx.talentPoolMember.findMany({
            where: {
              employmentId: { in: employmentIds },
              removedAt: null,
              pool: { isActive: true },
            },
            select: { pool: { select: { id: true, code: true, labels: true } } },
          }),
        ]);
        talent = {
          current: all[0] ?? null,
          history: all,
          positions: positions.map((p) => ({ ...p, labels: labelsOf(p.labels) })),
          successorFor: successorFor.map((s) => ({
            id: s.position.id,
            code: s.position.code,
            labels: labelsOf(s.position.labels),
            readiness: s.readiness,
          })),
          pools: pools.map((m) => ({ ...m.pool, labels: labelsOf(m.pool.labels) })),
        };
      }

      return {
        employee: {
          id: employee.id,
          displayName: displayName(employee.personalInfo[0]),
          employments: employee.employments.map((e) => ({
            id: e.id,
            companyCode: e.company.code,
            companyName: e.company.tradeName ?? e.company.legalName,
            employeeNumber: e.employeeNumber,
            hireDate: isoDay(e.hireDate),
            terminationDate: e.terminationDate ? isoDay(e.terminationDate) : null,
            isPrimary: e.isPrimary,
          })),
        },
        career: assignments.map((a) => ({
          from: isoDay(a.validFrom),
          to: a.validTo ? isoDay(a.validTo) : null,
          companyCode: a.employment.company.code,
          jobLabels: a.job ? labelsOf(a.job.labels) : null,
          orgUnitLabels: a.orgUnit?.versions[0] ? labelsOf(a.orgUnit.versions[0].labels) : null,
        })),
        skills: skills
          ? skills.map((s) => ({
              skillId: s.skillId,
              labels: labelsOf(s.skill.labels),
              level: s.level,
              source: s.source,
            }))
          : null,
        reviews: reviews.map((r) => ({
          id: r.id,
          campaignName: labelsOf(r.campaign.labels)['fr'] ?? '',
          year: r.campaign.year,
          status: r.status,
          overallRating: r.status === 'COMPLETED' || reviewsAllowed ? r.overallRating : null,
          objectivesScore:
            (r.status === 'COMPLETED' || reviewsAllowed) && r.objectivesScore !== null
              ? Number(r.objectivesScore)
              : null,
          completedAt: r.completedAt?.toISOString() ?? null,
        })),
        trainings: trainings.map((t) => ({
          sessionId: t.session.id,
          title: t.session.course.title,
          endDate: isoDay(t.session.endDate),
          status: t.status,
        })),
        talent,
        mobility: await this.mobility.wishesOf(tx, employmentIds, !self),
        feedback: feedback
          .filter((f) => self || feedbackManaged || f.requestedBy === actor.userId || read)
          .map((f) => ({
            requestId: f.id,
            template: {
              id: f.template.id,
              code: f.template.code,
              labels: labelsOf(f.template.labels),
            },
            status: f.status,
            closedAt: f.closedAt?.toISOString() ?? null,
            submitted: f._count.respondents,
            canSeeResults:
              f.status === 'CLOSED' && (self || feedbackManaged || f.requestedBy === actor.userId),
          })),
      };
    });
  }
}
