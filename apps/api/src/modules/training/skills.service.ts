import type {
  AssessSkill,
  EmployeeSkill,
  Skill,
  SkillCategory,
  SkillSource,
  skillCategoryInputSchema,
  skillInputSchema,
  updateSkillCategorySchema,
  updateSkillSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { requireAny } from './training-catalog.service.js';
import { audit, isoDay, labelsOf, notInUse, uniqueCode, utcToday } from './training-common.js';

const ASSESS = 'skill.employee:assess' as const;
const READ_RECORD = 'employee.record:read' as const;

const toCategory = (c: Prisma.SkillCategoryGetPayload<object>): SkillCategory => ({
  id: c.id,
  code: c.code,
  labels: labelsOf(c.labels),
  kind: c.kind,
});
const toSkill = (s: Prisma.SkillGetPayload<object>): Skill => ({
  id: s.id,
  code: s.code,
  labels: labelsOf(s.labels),
  categoryId: s.categoryId,
  description: s.description,
  isActive: s.isActive,
});

/**
 * Compétences (module « skill », ADR-067) : référentiel par catégorie, niveaux 1 à 4.
 * Niveau d'un collaborateur PAR ORIGINE : auto-déclaré (la personne elle-même), évalué
 * (manager, RH : `skill.employee:assess` sur la personne), acquis en formation (clôture
 * d'une session réussie). Le niveau retenu est le plus élevé.
 */
@Injectable()
export class SkillsService {
  constructor(private readonly db: TenantDatabase) {}

  private readCheck() {
    requireAny(
      'skill.referential:manage',
      ASSESS,
      'training.catalog:read',
      'training.catalog:manage',
      READ_RECORD,
    );
  }

  async categories(): Promise<SkillCategory[]> {
    this.readCheck();
    return this.db.run(async (tx) =>
      (await tx.skillCategory.findMany({ orderBy: { code: 'asc' } })).map(toCategory),
    );
  }

  createCategory(input: z.output<typeof skillCategoryInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await uniqueCode(
        () => tx.skillCategory.create({ data: { tenantId: actor.tenantId, ...input } }),
        'A category with this code already exists.',
      );
      await audit(tx, 'skill.category_created', { type: 'skill_category', id: c.id }, input);
      return toCategory(c);
    });
  }

  updateCategory(id: string, input: z.output<typeof updateSkillCategorySchema>) {
    return this.db.run(async (tx) => {
      if (!(await tx.skillCategory.findUnique({ where: { id } })))
        throw new ResourceNotFoundError();
      return toCategory(await tx.skillCategory.update({ where: { id }, data: input }));
    });
  }

  deleteCategory(id: string) {
    return this.db.run(async (tx) => {
      if (!(await tx.skillCategory.findUnique({ where: { id } })))
        throw new ResourceNotFoundError();
      await notInUse(
        () => tx.skillCategory.delete({ where: { id } }),
        'This category still contains skills.',
      );
    });
  }

  async skills(): Promise<Skill[]> {
    this.readCheck();
    return this.db.run(async (tx) =>
      (await tx.skill.findMany({ orderBy: { code: 'asc' } })).map(toSkill),
    );
  }

  createSkill(input: z.output<typeof skillInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.skillCategory.findUnique({ where: { id: input.categoryId } })))
        throw new ResourceNotFoundError('Unknown category.');
      const s = await uniqueCode(
        () => tx.skill.create({ data: { tenantId: actor.tenantId, ...input } }),
        'A skill with this code already exists.',
      );
      await audit(tx, 'skill.created', { type: 'skill', id: s.id }, { code: s.code });
      return toSkill(s);
    });
  }

  updateSkill(id: string, input: z.output<typeof updateSkillSchema>) {
    return this.db.run(async (tx) => {
      if (!(await tx.skill.findUnique({ where: { id } }))) throw new ResourceNotFoundError();
      if (
        input.categoryId &&
        !(await tx.skillCategory.findUnique({ where: { id: input.categoryId } }))
      )
        throw new ResourceNotFoundError('Unknown category.');
      return toSkill(await tx.skill.update({ where: { id }, data: input }));
    });
  }

  // ---- Compétences d'un collaborateur ---------------------------------------------
  /** Droits sur la personne : lecture du dossier ou soi-même ; évaluation ; auto-déclaration */
  private async rights(tx: TenantTransaction, employeeId: string) {
    const actor = currentTenantActor();
    const employee = await tx.employee.findUnique({
      where: { id: employeeId },
      select: { userId: true },
    });
    if (!employee) throw new ResourceNotFoundError();
    const self = employee.userId === actor.userId;
    const read = self || (await accessibleAmong(tx, READ_RECORD, [employeeId])).has(employeeId);
    if (!read) throw new ResourceNotFoundError();
    const assess = (await accessibleAmong(tx, ASSESS, [employeeId])).has(employeeId);
    return { self, assess };
  }

  async employeeSkills(employeeId: string): Promise<EmployeeSkill[]> {
    return this.db.run(async (tx) => {
      await this.rights(tx, employeeId);
      return this.list(tx, employeeId);
    });
  }

  private async list(tx: TenantTransaction, employeeId: string): Promise<EmployeeSkill[]> {
    const rows = await tx.employeeSkill.findMany({
      where: { employeeId },
      include: { skill: { include: { category: true } } },
      orderBy: { assessedOn: 'desc' },
    });
    const users = new Map(
      (
        await tx.user.findMany({
          where: { id: { in: rows.map((r) => r.assessedBy).filter((v): v is string => !!v) } },
          select: { id: true, displayName: true },
        })
      ).map((u) => [u.id, u.displayName]),
    );
    const bySkill = new Map<string, EmployeeSkill>();
    for (const r of rows) {
      const entry = bySkill.get(r.skillId) ?? {
        skillId: r.skillId,
        skillCode: r.skill.code,
        skillLabels: labelsOf(r.skill.labels),
        categoryLabels: labelsOf(r.skill.category.labels),
        level: 0,
        sources: [],
      };
      entry.level = Math.max(entry.level, r.level);
      entry.sources.push({
        source: r.source,
        level: r.level,
        assessedOn: isoDay(r.assessedOn),
        assessedBy: r.assessedBy ? (users.get(r.assessedBy) ?? null) : null,
        comment: r.comment,
      });
      bySkill.set(r.skillId, entry);
    }
    return [...bySkill.values()].sort((a, b) => a.skillCode.localeCompare(b.skillCode));
  }

  /** Auto-déclaration (soi-même) ou évaluation (manager, RH) ; une ligne par origine */
  async assess(employeeId: string, input: AssessSkill): Promise<EmployeeSkill[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const rights = await this.rights(tx, employeeId);
      if (!rights.assess) throw new ForbiddenError('You cannot assess this employee’s skills.');
      const skill = await tx.skill.findUnique({ where: { id: input.skillId } });
      if (!skill || !skill.isActive) throw new ResourceNotFoundError('Unknown skill.');
      const source: SkillSource = rights.self ? 'SELF' : 'ASSESSED';
      const data = {
        level: input.level,
        assessedOn: utcToday(),
        assessedBy: actor.userId,
        comment: input.comment ?? null,
      };
      await tx.employeeSkill.upsert({
        where: { employeeId_skillId_source: { employeeId, skillId: skill.id, source } },
        create: { tenantId: actor.tenantId, employeeId, skillId: skill.id, source, ...data },
        update: data,
      });
      await audit(
        tx,
        'skill.assessed',
        { type: 'employee', id: employeeId },
        {
          skill: skill.code,
          level: input.level,
          source,
        },
      );
      return this.list(tx, employeeId);
    });
  }

  /** Retrait d'une auto-déclaration ou d'une évaluation (jamais d'une acquisition en formation) */
  async remove(employeeId: string, skillId: string, source: 'SELF' | 'ASSESSED') {
    return this.db.run(async (tx) => {
      const rights = await this.rights(tx, employeeId);
      if (!rights.assess || (source === 'SELF') !== rights.self) {
        throw new ForbiddenError('You cannot remove this entry.');
      }
      await tx.employeeSkill.deleteMany({ where: { employeeId, skillId, source } });
      await audit(tx, 'skill.removed', { type: 'employee', id: employeeId }, { skillId, source });
      return this.list(tx, employeeId);
    });
  }

  /** Compétences acquises à la clôture d'une session réussie (niveau visé ; jamais abaissé) */
  async acquireFromTraining(
    tx: TenantTransaction,
    p: {
      employeeId: string;
      participantId: string;
      skills: { skillId: string; level: number }[];
      /** Date d’acquisition (reprise de l’historique : fin de la session) */
      assessedOn?: Date;
    },
  ) {
    const actor = currentTenantActor();
    for (const s of p.skills) {
      const key = { employeeId: p.employeeId, skillId: s.skillId, source: 'TRAINING' as const };
      const existing = await tx.employeeSkill.findUnique({
        where: { employeeId_skillId_source: key },
      });
      if (existing && existing.level >= s.level) continue;
      const data = {
        level: s.level,
        assessedOn: p.assessedOn ?? utcToday(),
        assessedBy: actor.userId,
        comment: null,
        participantId: p.participantId,
      };
      await tx.employeeSkill.upsert({
        where: { employeeId_skillId_source: key },
        create: { tenantId: actor.tenantId, ...key, ...data },
        update: data,
      });
    }
  }
}
