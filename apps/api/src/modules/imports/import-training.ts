import {
  ErrorCode,
  SKILL_KINDS,
  TRAINING_MODALITIES,
  TRAINING_PROVIDER_TYPES,
  courseInputSchema,
  skillCategoryInputSchema,
  skillInputSchema,
  trainingDomainInputSchema,
  trainingProviderInputSchema,
  trainingReasonInputSchema,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import {
  type ImportHandler,
  type ImportServices,
  LABEL_COLUMNS,
  type Values,
  choice,
  codeLabel,
  companyId,
  date,
  labelsOf,
  optional,
  parseBoolean,
  parseNumber,
  ref,
  rowError,
  text,
  validate,
} from './import-handlers.js';

/** Types d'import de la formation (ADR-079) */
export type TrainingImportKind =
  | 'TRAINING_DOMAINS'
  | 'TRAINING_PROVIDERS'
  | 'TRAINING_REASONS'
  | 'SKILL_CATEGORIES'
  | 'SKILLS'
  | 'TRAINING_COURSES'
  | 'TRAINING_HISTORY';

export const TRAINING_IMPORT_LABELS: Record<TrainingImportKind, (v: Values) => string> = {
  TRAINING_DOMAINS: codeLabel,
  TRAINING_PROVIDERS: (v) => text(v, 'name').slice(0, 200),
  TRAINING_REASONS: codeLabel,
  SKILL_CATEGORIES: codeLabel,
  SKILLS: codeLabel,
  TRAINING_COURSES: (v) => `${text(v, 'code')} — ${text(v, 'title')}`.slice(0, 200),
  TRAINING_HISTORY: (v) =>
    [
      text(v, 'company_code'),
      text(v, 'employee_number'),
      text(v, 'course_code'),
      text(v, 'start_date'),
    ]
      .join(' · ')
      .slice(0, 200),
};

/** Référence par code dans le référentiel de formation du client */
async function byCode(
  tx: TenantTransaction,
  v: Values,
  column: 'domain_code' | 'category_code' | 'course_code',
): Promise<string | undefined> {
  const code = text(v, column);
  if (!code) return undefined;
  const found =
    column === 'domain_code'
      ? await tx.trainingDomain.findFirst({ where: { code }, select: { id: true } })
      : column === 'category_code'
        ? await tx.skillCategory.findFirst({ where: { code }, select: { id: true } })
        : await tx.trainingCourse.findFirst({ where: { code }, select: { id: true } });
  if (!found) throw rowError(column, 'UNKNOWN_REFERENCE', `Unknown reference "${code}".`);
  return found.id;
}

/** Organisme désigné par son nom (insensible à la casse) ; plusieurs homonymes : ambigu */
async function providerByName(tx: TenantTransaction, v: Values) {
  const name = text(v, 'provider_name');
  if (!name) return null;
  const found = await tx.trainingProvider.findMany({
    where: { name: { equals: name, mode: 'insensitive' } },
    select: { id: true },
    take: 2,
  });
  if (!found.length) {
    throw rowError('provider_name', 'UNKNOWN_REFERENCE', `Unknown provider "${name}".`);
  }
  if (found.length > 1) {
    throw rowError(
      'provider_name',
      'AMBIGUOUS_REFERENCE',
      `Several providers are named "${name}".`,
    );
  }
  return found[0]!.id;
}

/** « CODE:niveau ; CODE:niveau » → compétences visées (niveau 1 à 4, 3 par défaut) */
async function courseSkills(tx: TenantTransaction, v: Values) {
  const raw = text(v, 'skills');
  if (!raw) return [];
  const out: { skillId: string; level: number }[] = [];
  for (const part of raw
    .split(/[;,]/)
    .map((p) => p.trim())
    .filter(Boolean)) {
    const [code, level] = part.split(':').map((x) => x.trim());
    const skill = await tx.skill.findFirst({ where: { code: code! }, select: { id: true } });
    if (!skill) throw rowError('skills', 'UNKNOWN_REFERENCE', `Unknown skill "${code}".`);
    const n = level ? Number(level) : 3;
    if (!Number.isInteger(n) || n < 1 || n > 4) {
      throw rowError('skills', 'INVALID_VALUE', 'Skill level: 1 to 4 (e.g. EXCEL:3).');
    }
    out.push({ skillId: skill.id, level: n });
  }
  return out;
}

const requiresDetails = (v: Values) =>
  text(v, 'requires_details')
    ? parseBoolean(text(v, 'requires_details'), 'requires_details')
    : false;

export function trainingHandlers(s: ImportServices): Record<TrainingImportKind, ImportHandler> {
  const needsModule = async () => {
    if (!(await s.modules()).has('training')) {
      throw rowError(null, ErrorCode.MODULE_DISABLED, 'The training module is not enabled.');
    }
  };
  return {
    TRAINING_DOMAINS: {
      label: TRAINING_IMPORT_LABELS.TRAINING_DOMAINS,
      columns: LABEL_COLUMNS,
      apply: async (_tx, v) => {
        await needsModule();
        const input = validate(
          trainingDomainInputSchema,
          { code: text(v, 'code'), labels: labelsOf(v) },
          LABEL_COLUMNS,
        );
        return (await s.catalog.createDomain(input)).id;
      },
    },
    TRAINING_PROVIDERS: {
      label: TRAINING_IMPORT_LABELS.TRAINING_PROVIDERS,
      columns: {
        name: 'name',
        type: 'type',
        email: 'email',
        registrationNumber: 'registration_number',
      },
      apply: async (tx, v) => {
        await needsModule();
        const name = text(v, 'name');
        // Pas de code : un organisme du même nom est un doublon
        if (
          name &&
          (await tx.trainingProvider.count({
            where: { name: { equals: name, mode: 'insensitive' } },
          }))
        ) {
          throw rowError('name', ErrorCode.CONFLICT, `A provider named "${name}" already exists.`);
        }
        const input = validate(
          trainingProviderInputSchema,
          {
            name,
            type: choice(optional(v, 'type'), TRAINING_PROVIDER_TYPES, 'type'),
            email: optional(v, 'email') ?? null,
            phone: optional(v, 'phone') ?? null,
            registrationNumber: optional(v, 'registration_number') ?? null,
            notes: optional(v, 'notes') ?? null,
          },
          { name: 'name', type: 'type', email: 'email', phone: 'phone', notes: 'notes' },
        );
        return (await s.catalog.createProvider(input)).id;
      },
    },
    TRAINING_REASONS: {
      label: TRAINING_IMPORT_LABELS.TRAINING_REASONS,
      columns: { ...LABEL_COLUMNS, requiresDetails: 'requires_details' },
      apply: async (_tx, v) => {
        await needsModule();
        const input = validate(
          trainingReasonInputSchema,
          { code: text(v, 'code'), labels: labelsOf(v), requiresDetails: requiresDetails(v) },
          LABEL_COLUMNS,
        );
        return (await s.catalog.createReason(input)).id;
      },
    },
    SKILL_CATEGORIES: {
      label: TRAINING_IMPORT_LABELS.SKILL_CATEGORIES,
      columns: { ...LABEL_COLUMNS, kind: 'kind' },
      apply: async (_tx, v) => {
        await needsModule();
        const input = validate(
          skillCategoryInputSchema,
          {
            code: text(v, 'code'),
            labels: labelsOf(v),
            kind: choice(optional(v, 'kind'), SKILL_KINDS, 'kind'),
          },
          { ...LABEL_COLUMNS, kind: 'kind' },
        );
        return (await s.skills.createCategory(input)).id;
      },
    },
    SKILLS: {
      label: TRAINING_IMPORT_LABELS.SKILLS,
      columns: { ...LABEL_COLUMNS, categoryId: 'category_code', description: 'description' },
      apply: async (tx, v) => {
        await needsModule();
        const categoryId = await byCode(tx, v, 'category_code');
        if (!categoryId) throw rowError('category_code', 'REQUIRED', 'A category is required.');
        const input = validate(
          skillInputSchema,
          {
            code: text(v, 'code'),
            labels: labelsOf(v),
            categoryId,
            description: optional(v, 'description') ?? null,
          },
          { ...LABEL_COLUMNS, description: 'description' },
        );
        return (await s.skills.createSkill(input)).id;
      },
    },
    TRAINING_COURSES: {
      label: TRAINING_IMPORT_LABELS.TRAINING_COURSES,
      columns: COURSE_COLUMNS,
      apply: async (tx, v) => {
        await needsModule();
        const cost = text(v, 'indicative_cost');
        const input = validate(
          courseInputSchema,
          {
            code: text(v, 'code'),
            title: text(v, 'title'),
            description: optional(v, 'description') ?? null,
            objectives: optional(v, 'objectives') ?? null,
            domainId: (await byCode(tx, v, 'domain_code')) ?? null,
            providerId: await providerByName(tx, v),
            modality: choice(optional(v, 'modality'), TRAINING_MODALITIES, 'modality'),
            durationHours: parseNumber(text(v, 'duration_hours'), 'duration_hours'),
            indicativeCost: cost ? parseNumber(cost, 'indicative_cost') : null,
            currencyCode: optional(v, 'currency_code')?.toUpperCase() ?? null,
            skills: await courseSkills(tx, v),
          },
          COURSE_COLUMNS,
        );
        return (await s.catalog.createCourse(input)).id;
      },
    },
    TRAINING_HISTORY: {
      label: TRAINING_IMPORT_LABELS.TRAINING_HISTORY,
      columns: {},
      apply: async (tx, v) => {
        await needsModule();
        const company = await companyId(tx, v);
        const employmentId = await ref(tx, company, v, 'employee_number');
        if (!employmentId) {
          throw rowError('employee_number', 'REQUIRED', 'An employee number is required.');
        }
        const courseId = await byCode(tx, v, 'course_code');
        if (!courseId) throw rowError('course_code', 'REQUIRED', 'A course is required.');
        const start = date(v, 'start_date');
        const end = date(v, 'end_date');
        if (!start) throw rowError('start_date', 'REQUIRED', 'A start date is required.');
        if (!end) throw rowError('end_date', 'REQUIRED', 'An end date is required.');
        const hours = text(v, 'hours_attended');
        const cost = text(v, 'cost');
        return s.sessions.recordHistory({
          companyId: company,
          employmentId,
          courseId,
          startDate: start,
          endDate: end,
          hoursAttended: hours ? parseNumber(hours, 'hours_attended') : null,
          result: choice(optional(v, 'result'), ['PASSED', 'FAILED'] as const, 'result') ?? null,
          sessionCost: cost ? parseNumber(cost, 'cost') : null,
          trainerName: optional(v, 'trainer_name') ?? null,
          location: optional(v, 'location') ?? null,
        });
      },
    },
  };
}

const COURSE_COLUMNS: Record<string, string> = {
  code: 'code',
  title: 'title',
  description: 'description',
  objectives: 'objectives',
  domainId: 'domain_code',
  providerId: 'provider_name',
  modality: 'modality',
  durationHours: 'duration_hours',
  indicativeCost: 'indicative_cost',
  currencyCode: 'currency_code',
  skills: 'skills',
};
