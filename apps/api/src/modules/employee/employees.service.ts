import {
  type AssignmentDto,
  type ChangeAssignment,
  type ChangePersonalInfo,
  type CreateIdentityDocument,
  type EmployeeDetail,
  type EmployeeListQuery,
  type EmployeeNumberSettings,
  type EmployeeSummary,
  type EmploymentStatus,
  ErrorCode,
  type HireEmployee,
  type IdentityDocument,
  type PersonalInfoDto,
  SENSITIVE_PERSONAL_FIELDS,
  type UnitMembers,
  formatEmployeeNumber,
  normalizeDocumentNumber,
  type updateEmployeeSchema,
} from '@ghr/contracts';
import {
  Prisma,
  SELF_SERVICE_ROLE,
  type TenantTransaction,
  endSelfServiceTx,
  grantSelfServiceTx,
} from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { companyFilter } from '../../core/authorization/capabilities.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  type Period,
  type UnitVersion,
  coversRange,
  createsCycle,
  planChange,
} from '../../core/dated/periods.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { type CursorPage, toCursorPage } from '../../core/http/pagination.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { EntityAttributesService } from '../builder/index.js';
import { createContractIn } from './contract-rules.js';
import {
  contractInclude,
  terminationInclude,
  toContractDto,
  toDocumentDto,
  toMovementDto,
  toTerminationDto,
} from './employee-mappers.js';
import { accessibleAmong, currentAssignment, employeeWhere, utcToday } from './employee-scope.js';

const READ = 'employee.record:read' as const;
const SENSITIVE = 'employee.record:read_sensitive' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
const MANAGE = 'employee.record:manage' as const;

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);
const toIsoOrNull = (d: Date | null) => (d ? toIso(d) : null);
const period = (v: { validFrom: Date; validTo: Date | null }): Period => ({
  from: toIso(v.validFrom),
  to: toIsoOrNull(v.validTo),
});
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;

const violation = (rule: string, message: string) =>
  new DomainError(ErrorCode.ORG_STRUCTURE_VIOLATION, 422, message, [
    { path: '', code: rule, message },
  ]);

/** Nom affiché : nom d'usage s'il existe, sinon prénom + nom */
const displayName = (p?: { firstName: string; lastName: string; preferredName: string | null }) =>
  p ? (p.preferredName ?? `${p.firstName} ${p.lastName}`) : '—';

export function employmentStatus(
  e: { hireDate: Date; terminationDate: Date | null },
  day: Date,
): EmploymentStatus {
  if (e.hireDate > day) return 'PRE_HIRE';
  if (e.terminationDate && e.terminationDate <= day) return 'TERMINATED';
  return 'ACTIVE';
}

const PERSONAL_KEYS = [
  'firstName',
  'lastName',
  'preferredName',
  'birthLastName',
  'nationalityCode',
  'birthDate',
  'gender',
  'maritalStatus',
  'personalEmail',
  'personalPhone',
] as const;

type PersonalRow = Prisma.EmployeePersonalInfoGetPayload<object>;

/** Identité : les champs C2 sont RETIRÉS (absents) sans `read_sensitive` (ADR-053) */
function toPersonal(p: PersonalRow, sensitive: boolean): PersonalInfoDto {
  const base: PersonalInfoDto = {
    firstName: p.firstName,
    lastName: p.lastName,
    preferredName: p.preferredName,
    birthLastName: p.birthLastName,
    nationalityCode: p.nationalityCode,
  };
  if (!sensitive) return base;
  return {
    ...base,
    birthDate: toIsoOrNull(p.birthDate),
    gender: p.gender as PersonalInfoDto['gender'],
    maritalStatus: p.maritalStatus as PersonalInfoDto['maritalStatus'],
    personalEmail: p.personalEmail,
    personalPhone: p.personalPhone,
  };
}

/** Données d'identité à écrire (dates ISO → Date) */
function personalData(input: Record<string, unknown>) {
  const data: Record<string, unknown> = {};
  for (const key of PERSONAL_KEYS) {
    if (!(key in input) || input[key] === undefined) continue;
    const value = input[key];
    data[key] = key === 'birthDate' && typeof value === 'string' ? toDate(value) : value;
  }
  return data;
}

const nameSelect = {
  where: {} as Prisma.EmployeePersonalInfoWhereInput,
  take: 1,
  orderBy: { validFrom: 'desc' as const },
  select: { firstName: true, lastName: true, preferredName: true },
};

/**
 * Dossier collaborateur (T5-03 / T5-04, ADR-053). Accès filtré par le ScopeCompiler à CHAQUE
 * opération ; niveau de lecture (C2, C3) évalué DOSSIER PAR DOSSIER ; données C3 chiffrées.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly attributes: EntityAttributesService,
    private readonly capabilities: CapabilityService,
  ) {}

  /**
   * Identité affichée : version en vigueur, sinon la PROCHAINE (collaborateur pré-embauché,
   * dont l'identité commence à la date d'entrée) — versions non terminées, la plus ancienne.
   */
  private names(day: Date) {
    return {
      ...nameSelect,
      where: { OR: [{ validTo: null }, { validTo: { gt: day } }] },
      orderBy: { validFrom: 'asc' as const },
    };
  }

  private async audit(
    tx: TenantTransaction,
    action: string,
    employeeId: string,
    after?: unknown,
    before?: unknown,
  ) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'employee',
      action,
      entityType: 'employee',
      entityId: employeeId,
      before,
      after,
    });
  }

  /** Dossier accessible pour la permission (sinon 404 : son existence n'est pas révélée) */
  private async ensureAccess(
    tx: TenantTransaction,
    employeeId: string,
    permission: typeof READ | typeof MANAGE,
  ) {
    const where = await employeeWhere(tx, permission);
    const found = where
      ? await tx.employee.findFirst({
          where: { AND: [{ id: employeeId }, where] },
          select: { id: true },
        })
      : null;
    if (!found) {
      // Lisible mais pas modifiable : refus explicite plutôt que « introuvable »
      if (
        permission === MANAGE &&
        (await accessibleAmong(tx, READ, [employeeId])).has(employeeId)
      ) {
        throw new ForbiddenError(
          'This employee record is outside the scope of your management rights.',
        );
      }
      throw new ResourceNotFoundError();
    }
  }

  /** Noms affichés des utilisateurs (demandeurs, auteurs de tâches) */
  async userNames(tx: TenantTransaction, ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
    if (!unique.length) return new Map();
    const rows = await tx.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((u) => [u.id, u.displayName]));
  }

  private async builderEnabled(): Promise<boolean> {
    return (await this.capabilities.modules(currentTenantActor().tenantId)).has('builder');
  }

  // -------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------
  async list(query: EmployeeListQuery): Promise<CursorPage<EmployeeSummary>> {
    const day = utcToday();
    return this.db.run(async (tx) => {
      const scope = await employeeWhere(tx, READ);
      if (!scope) return { data: [], page: { limit: query.limit, nextCursor: null } };
      const filters: Prisma.EmployeeWhereInput[] = [scope];
      if (query.q) {
        filters.push({
          OR: [
            {
              personalInfo: {
                some: {
                  OR: [
                    { firstName: { contains: query.q, mode: 'insensitive' } },
                    { lastName: { contains: query.q, mode: 'insensitive' } },
                    { preferredName: { contains: query.q, mode: 'insensitive' } },
                  ],
                },
              },
            },
            { employments: { some: { employeeNumber: { equals: query.q } } } },
          ],
        });
      }
      if (query.companyId) filters.push({ employments: { some: { companyId: query.companyId } } });
      if (query.orgUnitId) {
        filters.push({
          employments: {
            some: {
              assignments: {
                some: { AND: [currentAssignment(day), { orgUnitId: query.orgUnitId }] },
              },
            },
          },
        });
      }
      if (query.status) {
        const primary: Prisma.EmploymentWhereInput =
          query.status === 'PRE_HIRE'
            ? { hireDate: { gt: day } }
            : query.status === 'TERMINATED'
              ? { terminationDate: { lte: day } }
              : {
                  hireDate: { lte: day },
                  OR: [{ terminationDate: null }, { terminationDate: { gt: day } }],
                };
        filters.push({ employments: { some: { AND: [{ isPrimary: true }, primary] } } });
      }
      if (query.documentNumber) {
        // Recherche exacte par index aveugle, limitée aux dossiers du périmètre C3
        const restricted = await employeeWhere(tx, RESTRICTED);
        if (!restricted)
          throw new ForbiddenError('Searching by document number requires restricted-data rights.');
        const bidx = await this.cipher.blindIndex(
          tx,
          currentTenantActor().tenantId,
          'identity-number',
          normalizeDocumentNumber(query.documentNumber),
        );
        filters.push(restricted, {
          identityDocuments: { some: { numberBidx: new Uint8Array(bidx) } },
        });
      }
      const rows = await tx.employee.findMany({
        where: { AND: filters },
        take: query.limit + 1,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          personalInfo: this.names(day),
          employments: {
            where: { isPrimary: true },
            take: 1,
            select: {
              id: true,
              employeeNumber: true,
              hireDate: true,
              terminationDate: true,
              company: { select: { code: true } },
              assignments: {
                where: currentAssignment(day),
                take: 1,
                select: {
                  orgUnit: {
                    select: {
                      id: true,
                      code: true,
                      versions: {
                        where: {
                          validFrom: { lte: day },
                          OR: [{ validTo: null }, { validTo: { gt: day } }],
                        },
                        take: 1,
                        select: { labels: true },
                      },
                    },
                  },
                  job: { select: { id: true, code: true, labels: true } },
                  manager: {
                    select: { employee: { select: { id: true, personalInfo: this.names(day) } } },
                  },
                },
              },
            },
          },
        },
      });
      return toCursorPage(rows, query.limit, (r): EmployeeSummary => {
        const employment = r.employments[0];
        const a = employment?.assignments[0];
        return {
          id: r.id,
          displayName: displayName(r.personalInfo[0]),
          employment: employment
            ? {
                id: employment.id,
                companyCode: employment.company.code,
                employeeNumber: employment.employeeNumber,
                status: employmentStatus(employment, day),
                hireDate: toIso(employment.hireDate),
              }
            : null,
          orgUnit: a?.orgUnit
            ? {
                id: a.orgUnit.id,
                code: a.orgUnit.code,
                labels: labelsOf(a.orgUnit.versions[0]?.labels ?? {}),
              }
            : null,
          job: a?.job ? { id: a.job.id, code: a.job.code, labels: labelsOf(a.job.labels) } : null,
          manager: a?.manager
            ? {
                employeeId: a.manager.employee.id,
                displayName: displayName(a.manager.employee.personalInfo[0]),
              }
            : null,
        };
      });
    });
  }

  async detail(employeeId: string): Promise<EmployeeDetail> {
    const day = utcToday();
    return this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, READ);
      const level = async (
        p: typeof SENSITIVE | typeof RESTRICTED | typeof MANAGE | 'employee.movement:request',
      ) => (await accessibleAmong(tx, p, [employeeId])).has(employeeId);
      const [sensitive, restricted, manage, request] = await Promise.all([
        level(SENSITIVE),
        level(RESTRICTED),
        level(MANAGE),
        level('employee.movement:request'),
      ]);
      const e = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        include: {
          personalInfo: { orderBy: { validFrom: 'asc' } },
          user: { select: { id: true, email: true, displayName: true } },
          identityDocuments: restricted ? { orderBy: { createdAt: 'asc' } } : false,
          // Documents : seuls ceux dont la confidentialité est lisible SUR CE DOSSIER (ADR-055)
          documents: {
            where: {
              confidentiality: {
                in: [
                  'C1',
                  ...(sensitive ? (['C2'] as const) : []),
                  ...(restricted ? (['C3'] as const) : []),
                ],
              },
            },
            orderBy: { createdAt: 'desc' },
            include: { documentType: true, file: true },
          },
          employments: {
            orderBy: [{ isPrimary: 'desc' }, { hireDate: 'desc' }],
            include: {
              company: { select: { id: true, code: true, legalName: true } },
              assignments: {
                orderBy: { validFrom: 'asc' },
                include: {
                  orgUnit: {
                    select: {
                      id: true,
                      code: true,
                      versions: { select: { labels: true, validFrom: true, validTo: true } },
                    },
                  },
                  establishment: { select: { id: true, code: true, name: true } },
                  costCenter: { select: { id: true, code: true } },
                  job: { select: { id: true, code: true, labels: true } },
                  manager: {
                    select: {
                      id: true,
                      employee: { select: { id: true, personalInfo: this.names(day) } },
                    },
                  },
                },
              },
              contracts: { orderBy: { startDate: 'asc' }, include: contractInclude },
              terminations: {
                where: { status: 'PLANNED' },
                take: 1,
                include: terminationInclude,
              },
              movements: { orderBy: { createdAt: 'desc' }, take: 20 },
            },
          },
        },
      });
      const current =
        e.personalInfo.find((p) => p.validFrom <= day && (!p.validTo || p.validTo > day)) ??
        e.personalInfo.at(-1)!;
      const self = { id: e.id, displayName: displayName(current) };
      const userNames = await this.userNames(tx, [
        ...e.employments.flatMap((m) => m.movements.map((v) => v.requestedBy)),
        ...e.employments.flatMap((m) =>
          m.terminations.flatMap((t) => t.tasks.map((k) => k.doneBy)),
        ),
        ...e.documents.map((d) => d.createdBy),
      ]);
      const unitLabel = (
        versions: { labels: Prisma.JsonValue; validFrom: Date; validTo: Date | null }[],
        at: Date,
      ) =>
        labelsOf(
          (
            versions.find((v) => v.validFrom <= at && (!v.validTo || v.validTo > at)) ??
            versions.at(-1)
          )?.labels ?? {},
        );
      return {
        id: e.id,
        displayName: displayName(current),
        access: {
          sensitive,
          restricted,
          manage,
          // Demande de mouvement : jamais sur son propre dossier (séparation des tâches)
          requestMovement: (manage || request) && e.user?.id !== currentTenantActor().userId,
        },
        personal: toPersonal(current, sensitive),
        personalHistory: e.personalInfo.map((p) => ({
          ...toPersonal(p, sensitive),
          validFrom: toIso(p.validFrom),
          validTo: toIsoOrNull(p.validTo),
        })),
        employments: e.employments.map((m) => ({
          id: m.id,
          company: m.company,
          employeeNumber: m.employeeNumber,
          hireDate: toIso(m.hireDate),
          seniorityDate: toIso(m.seniorityDate),
          terminationDate: toIsoOrNull(m.terminationDate),
          status: employmentStatus(m, day),
          isPrimary: m.isPrimary,
          assignments: m.assignments.map((a): AssignmentDto => ({
            id: a.id,
            validFrom: toIso(a.validFrom),
            validTo: toIsoOrNull(a.validTo),
            orgUnit: a.orgUnit
              ? {
                  id: a.orgUnit.id,
                  code: a.orgUnit.code,
                  labels: unitLabel(a.orgUnit.versions, a.validFrom),
                }
              : null,
            establishment: a.establishment,
            costCenter: a.costCenter,
            job: a.job ? { id: a.job.id, code: a.job.code, labels: labelsOf(a.job.labels) } : null,
            manager: a.manager
              ? {
                  employmentId: a.manager.id,
                  employeeId: a.manager.employee.id,
                  displayName: displayName(a.manager.employee.personalInfo[0]),
                }
              : null,
            fte: Number(a.fte),
          })),
          contracts: m.contracts.map((c) => toContractDto(c, day)),
          termination: m.terminations[0]
            ? toTerminationDto(m.terminations[0], day, userNames)
            : null,
          movements: m.movements.map((v) => toMovementDto(v, self, userNames)),
        })),
        ...(restricted
          ? {
              identityDocuments: (e.identityDocuments ?? []).map((d): IdentityDocument => ({
                id: d.id,
                docType: d.docType,
                numberMasked: `•••• ${d.numberLast4}`,
                issuingCountry: d.issuingCountry,
                expiresOn: toIsoOrNull(d.expiresOn),
              })),
            }
          : {}),
        documents: e.documents.map((d) => toDocumentDto(d, userNames)),
        photoId: e.photoFileId,
        user: e.user,
        attributes: (await this.builderEnabled())
          ? await this.attributes.read(tx, 'EMPLOYEE', e.customAttributes, {
              hideSensitive: !sensitive,
            })
          : null,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Affectations : contrôles sur la PÉRIODE (organisation à date, ADR-052)
  // -------------------------------------------------------------------------
  private async validateAssignment(
    tx: TenantTransaction,
    employment: { id: string; companyId: string; hireDate: Date; terminationDate: Date | null },
    s: {
      orgUnitId: string | null;
      establishmentId: string | null;
      managerEmploymentId: string | null;
      costCenterId: string | null;
      jobId: string | null;
    },
    range: Period,
  ) {
    const end = employment.terminationDate ? toIso(employment.terminationDate) : null;
    if (range.from < toIso(employment.hireDate) || (end && (range.to === null || range.to > end))) {
      throw violation('OUTSIDE_EMPLOYMENT', 'The assignment period is outside the employment.');
    }
    if (s.orgUnitId) {
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: s.orgUnitId },
        include: { versions: true },
      });
      if (
        !unit ||
        unit.companyId !== employment.companyId ||
        !coversRange(unit.versions.map(period), range)
      ) {
        throw violation(
          'UNIT_INVALID',
          'The unit belongs to another company or is not active over the whole period.',
        );
      }
    }
    if (s.establishmentId) {
      const est = await tx.establishment.findUnique({ where: { id: s.establishmentId } });
      if (!est || est.companyId !== employment.companyId || !coversRange([period(est)], range)) {
        throw violation(
          'ESTABLISHMENT_INVALID',
          'The establishment belongs to another company or is not open over the whole period.',
        );
      }
    }
    if (s.costCenterId) {
      const cc = await tx.costCenter.findUnique({ where: { id: s.costCenterId } });
      if (!cc || cc.companyId !== employment.companyId || !coversRange([period(cc)], range)) {
        throw violation('COST_CENTER_INVALID', 'Invalid cost center for this period.');
      }
    }
    if (s.jobId) {
      const job = await tx.job.findUnique({ where: { id: s.jobId } });
      if (!job || !job.isActive) throw violation('JOB_INACTIVE', 'Unknown or inactive job.');
    }
    if (s.managerEmploymentId) {
      const manager = await tx.employment.findUnique({ where: { id: s.managerEmploymentId } });
      const managerPeriod: Period = {
        from: manager ? toIso(manager.hireDate) : '9999-12-31',
        to: manager ? toIsoOrNull(manager.terminationDate) : null,
      };
      if (!manager || manager.id === employment.id || !coversRange([managerPeriod], range)) {
        throw violation('MANAGER_INVALID', 'The manager is not employed over the whole period.');
      }
      // Ligne hiérarchique sans boucle, à chaque date où elle change dans la période
      const chain = (
        await tx.employeeAssignment.findMany({
          where: { managerEmploymentId: { not: null } },
          select: { employmentId: true, managerEmploymentId: true, validFrom: true, validTo: true },
        })
      ).map((a): UnitVersion => ({
        unitId: a.employmentId,
        parentId: a.managerEmploymentId,
        ...period(a),
      }));
      if (createsCycle(chain, employment.id, s.managerEmploymentId, range)) {
        throw violation(
          'MANAGER_CYCLE',
          'The employee would become a manager of their own manager.',
        );
      }
    }
  }

  /** Numéro suivant de la séquence de la société (ligne verrouillée jusqu'à la fin de la transaction) */
  private async nextEmployeeNumber(tx: TenantTransaction, companyId: string): Promise<string> {
    const tenantId = currentTenantActor().tenantId;
    await tx.$executeRaw`
      INSERT INTO employee_number_sequences (tenant_id, company_id, updated_at)
      VALUES (${tenantId}::uuid, ${companyId}::uuid, now()) ON CONFLICT DO NOTHING`;
    const [row] = await tx.$queryRaw<{ prefix: string; padding: number; value: bigint }[]>`
      UPDATE employee_number_sequences SET next_value = next_value + 1, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND company_id = ${companyId}::uuid
       RETURNING prefix, padding, next_value - 1 AS value`;
    if (!row) throw new Error('Employee number sequence unavailable');
    return formatEmployeeNumber(row, Number(row.value));
  }

  /**
   * Matricule repris (import) : s'il suit le format de la société (préfixe + chiffres), la
   * séquence est portée au-delà pour que les prochains matricules attribués ne l'utilisent pas.
   */
  private async reserveSuppliedNumber(
    tx: TenantTransaction,
    companyId: string,
    supplied: string,
  ): Promise<string> {
    const tenantId = currentTenantActor().tenantId;
    await tx.$executeRaw`
      INSERT INTO employee_number_sequences (tenant_id, company_id, updated_at)
      VALUES (${tenantId}::uuid, ${companyId}::uuid, now()) ON CONFLICT DO NOTHING`;
    const [sequence] = await tx.$queryRaw<{ prefix: string }[]>`
      SELECT prefix FROM employee_number_sequences
       WHERE tenant_id = ${tenantId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    const prefix = sequence?.prefix ?? '';
    const digits = supplied.startsWith(prefix) ? supplied.slice(prefix.length) : '';
    if (/^\d{1,12}$/.test(digits)) {
      await tx.$executeRaw`
        UPDATE employee_number_sequences
           SET next_value = GREATEST(next_value, ${BigInt(digits) + 1n}), updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid AND company_id = ${companyId}::uuid`;
    }
    return supplied;
  }

  // -------------------------------------------------------------------------
  // Écritures
  // -------------------------------------------------------------------------
  async hire(input: HireEmployee): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } });
      const visible = companyFilter(actor.capabilities.scopesFor(MANAGE));
      if (!company || visible.kind === 'none') throw new ResourceNotFoundError('Unknown company.');
      const hire = toDate(input.hireDate);
      if (hire < company.validFrom || (company.validTo && hire >= company.validTo)) {
        throw violation('COMPANY_INACTIVE', 'The company is not active at the hire date.');
      }
      const employee = await tx.employee.create({
        data: { tenantId: actor.tenantId, createdBy: actor.userId },
      });
      const {
        companyId: _c,
        hireDate: _h,
        seniorityDate,
        assignment,
        customAttributes,
        contract: _contract,
        employeeNumber: suppliedNumber,
        ...personal
      } = input;
      await tx.employeePersonalInfo.create({
        data: {
          tenantId: actor.tenantId,
          employeeId: employee.id,
          ...(personalData(personal) as { firstName: string; lastName: string }),
          validFrom: hire,
          createdBy: actor.userId,
        },
      });
      let employeeNumber: string;
      let employment;
      try {
        employeeNumber = suppliedNumber
          ? await this.reserveSuppliedNumber(tx, company.id, suppliedNumber)
          : await this.nextEmployeeNumber(tx, company.id);
        employment = await tx.employment.create({
          data: {
            tenantId: actor.tenantId,
            employeeId: employee.id,
            companyId: company.id,
            employeeNumber,
            hireDate: hire,
            seniorityDate: seniorityDate ? toDate(seniorityDate) : hire,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError(
            suppliedNumber
              ? 'This employee number is already used in the company.'
              : 'The next employee number is already used: adjust the numbering settings of the company.',
          );
        }
        throw error;
      }
      const situation = {
        orgUnitId: assignment?.orgUnitId ?? null,
        establishmentId: assignment?.establishmentId ?? null,
        managerEmploymentId: assignment?.managerEmploymentId ?? null,
        costCenterId: assignment?.costCenterId ?? null,
        jobId: assignment?.jobId ?? null,
      };
      await this.validateAssignment(tx, employment, situation, { from: input.hireDate, to: null });
      await tx.employeeAssignment.create({
        data: {
          tenantId: actor.tenantId,
          employmentId: employment.id,
          ...situation,
          fte: assignment?.fte ?? 1,
          validFrom: hire,
          createdBy: actor.userId,
        },
      });
      if (input.contract) {
        await createContractIn(tx, employment.id, {
          contractTypeId: input.contract.contractTypeId,
          startDate: input.hireDate,
          endDate: input.contract.endDate ?? null,
          probationEndDate: input.contract.probationEndDate ?? null,
        });
      }
      // Le dossier créé doit relever du périmètre de gestion (et C2 du périmètre C2)
      if (!(await accessibleAmong(tx, MANAGE, [employee.id])).has(employee.id)) {
        throw new ForbiddenError('This hire falls outside the scope of your management rights.');
      }
      const sensitiveFields = SENSITIVE_PERSONAL_FIELDS.filter((k) => personal[k] != null);
      if (
        sensitiveFields.length &&
        !(await accessibleAmong(tx, SENSITIVE, [employee.id])).has(employee.id)
      ) {
        throw new ForbiddenError('Confidential (C2) data requires the corresponding rights.');
      }
      if (customAttributes && Object.keys(customAttributes).length) {
        if (!(await this.builderEnabled())) {
          throw new DomainError(ErrorCode.MODULE_DISABLED, 403, 'Custom fields are not enabled.');
        }
        const allowSensitive = (await accessibleAmong(tx, SENSITIVE, [employee.id])).has(
          employee.id,
        );
        await tx.employee.update({
          where: { id: employee.id },
          data: {
            customAttributes: await this.attributes.validate(
              tx,
              'EMPLOYEE',
              customAttributes,
              null,
              { allowSensitive },
            ),
          },
        });
      }
      // Journal : aucune valeur C2 / C3 (seulement les champs renseignés)
      await this.audit(tx, 'employee.hired', employee.id, {
        companyId: company.id,
        employeeNumber,
        hireDate: input.hireDate,
        assignment: situation,
        sensitiveFieldsSet: sensitiveFields,
      });
      return employee.id;
    });
    return this.detail(employeeId);
  }

  /** Changement daté de l'identité (scission de la version en vigueur, ou correction) */
  async changePersonal(employeeId: string, input: ChangePersonalInfo): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, MANAGE);
      const changed = PERSONAL_KEYS.filter((k) => k in input && input[k] !== undefined);
      const sensitiveFields = changed.filter((k) =>
        (SENSITIVE_PERSONAL_FIELDS as readonly string[]).includes(k),
      );
      if (
        sensitiveFields.length &&
        !(await accessibleAmong(tx, SENSITIVE, [employeeId])).has(employeeId)
      ) {
        throw new ForbiddenError('Confidential (C2) data requires the corresponding rights.');
      }
      const versions = await tx.employeePersonalInfo.findMany({ where: { employeeId } });
      const plan = planChange(
        versions.map((v) => ({ id: v.id, ...period(v) })),
        input.effectiveDate,
      );
      if (plan === 'BEFORE_CREATION')
        throw violation('BEFORE_CREATION', 'The date precedes the record.');
      if (plan === 'UNIT_INACTIVE')
        throw violation('UNIT_INACTIVE', 'No identity version at this date.');
      const current = versions.find((v) => v.id === plan.versionId)!;
      const data = personalData(input as Record<string, unknown>);
      if (plan.kind === 'update') {
        await tx.employeePersonalInfo.update({
          where: { id: current.id },
          data: { ...data, updatedBy: actor.userId },
        });
      } else {
        const {
          id: _id,
          createdAt: _ca,
          updatedAt: _ua,
          validFrom: _vf,
          validTo,
          ...rest
        } = current;
        await tx.employeePersonalInfo.update({
          where: { id: current.id },
          data: { validTo: toDate(input.effectiveDate), updatedBy: actor.userId },
        });
        await tx.employeePersonalInfo.create({
          data: {
            ...rest,
            ...data,
            validFrom: toDate(input.effectiveDate),
            validTo,
            createdBy: actor.userId,
            updatedBy: null,
          },
        });
      }
      await this.audit(tx, 'employee.personal_changed', employeeId, {
        effectiveDate: input.effectiveDate,
        correction: plan.kind === 'update',
        changedFields: changed,
      });
    });
    return this.detail(employeeId);
  }

  async changeAssignment(employmentId: string, input: ChangeAssignment): Promise<EmployeeDetail> {
    let employeeId = '';
    await this.db.run(async (tx) => {
      const employment = await tx.employment.findUnique({
        where: { id: employmentId },
        select: { employeeId: true },
      });
      if (!employment) throw new ResourceNotFoundError();
      employeeId = employment.employeeId;
      await this.ensureAccess(tx, employeeId, MANAGE);
      const { effectiveDate, ...changes } = input;
      const applied = await this.applyAssignmentChange(tx, employmentId, changes, effectiveDate);
      // Le dossier doit rester dans le périmètre de gestion (pas de « mutation » vers l'extérieur)
      if (!(await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId)) {
        throw new ForbiddenError(
          'This change would move the record outside the scope of your management rights.',
        );
      }
      await this.audit(tx, 'employee.assignment_changed', employeeId, applied);
    });
    return this.detail(employeeId);
  }

  /**
   * Changement d'affectation daté (scission ou correction), contrôlé sur la période. Utilisé
   * par les changements directs et par les MOUVEMENTS validés (`movementId`) ; `dryRun` :
   * contrôle seul (dépôt d'une demande de mouvement). Aucun contrôle de périmètre ici.
   */
  async applyAssignmentChange(
    tx: TenantTransaction,
    employmentId: string,
    changes: Omit<ChangeAssignment, 'effectiveDate'>,
    effectiveDate: string,
    options: { movementId?: string; dryRun?: boolean } = {},
  ) {
    const actor = currentTenantActor();
    {
      const employment = await tx.employment.findUnique({
        where: { id: employmentId },
        include: { assignments: true },
      });
      if (!employment) throw new ResourceNotFoundError();
      const input = { ...changes, effectiveDate };
      const plan = planChange(
        employment.assignments.map((a) => ({ id: a.id, ...period(a) })),
        input.effectiveDate,
      );
      if (plan === 'BEFORE_CREATION')
        throw violation('OUTSIDE_EMPLOYMENT', 'The date precedes the hire date.');
      if (plan === 'UNIT_INACTIVE')
        throw violation('OUTSIDE_EMPLOYMENT', 'No assignment at this date.');
      const current = employment.assignments.find((a) => a.id === plan.versionId)!;
      const pick = <
        K extends
          'orgUnitId' | 'establishmentId' | 'managerEmploymentId' | 'costCenterId' | 'jobId',
      >(
        k: K,
      ) => (input[k] !== undefined ? (input[k] ?? null) : current[k]);
      const situation = {
        orgUnitId: pick('orgUnitId'),
        establishmentId: pick('establishmentId'),
        managerEmploymentId: pick('managerEmploymentId'),
        costCenterId: pick('costCenterId'),
        jobId: pick('jobId'),
      };
      await this.validateAssignment(tx, employment, situation, plan.period);
      const fte = input.fte ?? Number(current.fte);
      const movementId = options.movementId ?? null;
      if (options.dryRun) {
        // Contrôle seul
      } else if (plan.kind === 'update') {
        await tx.employeeAssignment.update({
          where: { id: current.id },
          data: {
            ...situation,
            fte,
            movementId: movementId ?? current.movementId,
            updatedBy: actor.userId,
          },
        });
      } else {
        await tx.employeeAssignment.update({
          where: { id: current.id },
          data: { validTo: toDate(input.effectiveDate), updatedBy: actor.userId },
        });
        await tx.employeeAssignment.create({
          data: {
            tenantId: actor.tenantId,
            employmentId,
            ...situation,
            fte,
            movementId,
            validFrom: toDate(input.effectiveDate),
            validTo: current.validTo,
            createdBy: actor.userId,
          },
        });
      }
      return {
        employmentId,
        employeeId: employment.employeeId,
        ...plan.period,
        ...situation,
        fte,
        correction: plan.kind === 'update',
      };
    }
  }

  async update(
    employeeId: string,
    input: z.infer<typeof updateEmployeeSchema>,
  ): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, MANAGE);
      const employee = await tx.employee.findUniqueOrThrow({ where: { id: employeeId } });
      const data: Prisma.EmployeeUncheckedUpdateInput = {
        updatedBy: actor.userId,
        version: { increment: 1 },
      };
      if (input.userId !== undefined) {
        // Séparation des tâches : se lier soi-même à un dossier ouvrirait l'accès « soi-même »
        if (input.userId === actor.userId) {
          throw new DomainError(
            ErrorCode.SOD_VIOLATION,
            403,
            'You cannot link your own account to an employee record.',
          );
        }
        if (
          input.userId &&
          !(await tx.user.findUnique({ where: { id: input.userId }, select: { id: true } }))
        ) {
          throw new ResourceNotFoundError('Unknown user.');
        }
        data.userId = input.userId;
      }
      if (input.customAttributes) {
        if (!(await this.builderEnabled())) {
          throw new DomainError(ErrorCode.MODULE_DISABLED, 403, 'Custom fields are not enabled.');
        }
        const allowSensitive = (await accessibleAmong(tx, SENSITIVE, [employeeId])).has(employeeId);
        data.customAttributes = await this.attributes.validate(
          tx,
          'EMPLOYEE',
          input.customAttributes,
          employee.customAttributes,
          { allowSensitive },
        );
      }
      try {
        await tx.employee.update({ where: { id: employeeId }, data });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('This user account is already linked to another employee.');
        }
        throw error;
      }
      await this.audit(tx, 'employee.updated', employeeId, {
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        ...(input.customAttributes
          ? { customAttributes: Object.keys(input.customAttributes) }
          : {}),
      });
      if (input.userId !== undefined && input.userId !== employee.userId) {
        await this.syncSelfService(tx, employeeId, employee.userId, input.userId);
      }
    });
    // Droits recalculés après validation (attribution automatique du libre-service)
    if (input.userId !== undefined)
      this.capabilities.invalidateTenant(currentTenantActor().tenantId);
    return this.detail(employeeId);
  }

  /**
   * Libre-service du collaborateur (ADR-060) : le compte relié reçoit le rôle « Collaborateur »
   * (périmètre « soi-même ») ; l'ancien compte perd celui qui lui avait été attribué
   * automatiquement (jamais une attribution manuelle). Conséquence de la liaison, qui exige
   * déjà la gestion du dossier : ni double validation, ni contrôle de délégation (rôle
   * minimal, limité au dossier de la personne).
   */
  private async syncSelfService(
    tx: TenantTransaction,
    employeeId: string,
    previousUserId: string | null,
    nextUserId: string | null,
  ) {
    const actor = currentTenantActor();
    if (previousUserId) {
      for (const assignmentId of await endSelfServiceTx(tx, previousUserId, actor.userId)) {
        await recordUserAudit(tx, actor.tenantId, {
          action: 'assignment.revoked',
          entityType: 'user',
          entityId: previousUserId,
          before: { assignmentId, role: SELF_SERVICE_ROLE, automatic: true, employeeId },
        });
      }
    }
    if (nextUserId) {
      const granted = await grantSelfServiceTx(tx, actor.tenantId, nextUserId, actor.userId);
      if (granted) {
        await recordUserAudit(tx, actor.tenantId, {
          action: 'assignment.created',
          entityType: 'user',
          entityId: nextUserId,
          after: {
            assignmentId: granted.assignmentId,
            role: SELF_SERVICE_ROLE,
            scopes: [{ type: 'SELF' }],
            automatic: true,
            reason: 'employee_record_linked',
            employeeId,
          },
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Pièces d'identité (C3)
  // -------------------------------------------------------------------------
  private async ensureRestricted(tx: TenantTransaction, employeeId: string) {
    if (!(await accessibleAmong(tx, RESTRICTED, [employeeId])).has(employeeId)) {
      throw new ForbiddenError('Restricted (C3) data requires the corresponding rights.');
    }
  }

  async addIdentityDocument(
    employeeId: string,
    input: CreateIdentityDocument,
  ): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, MANAGE);
      await this.ensureRestricted(tx, employeeId);
      const normalized = normalizeDocumentNumber(input.number);
      // Identifiant connu AVANT le chiffrement : il fait partie du contexte authentifié (AAD)
      const id = uuidv7();
      const doc = await tx.employeeIdentityDocument.create({
        data: {
          id,
          tenantId: actor.tenantId,
          employeeId,
          docType: input.docType,
          numberEnc: await this.cipher.encrypt(
            tx,
            actor.tenantId,
            input.number.trim(),
            `identity-number:${id}`,
          ),
          numberBidx: new Uint8Array(
            await this.cipher.blindIndex(tx, actor.tenantId, 'identity-number', normalized),
          ),
          numberLast4: normalized.slice(-4),
          issuingCountry: input.issuingCountry,
          expiresOn: input.expiresOn ? toDate(input.expiresOn) : null,
          createdBy: actor.userId,
        },
      });
      await this.audit(tx, 'employee.identity_document_added', employeeId, {
        documentId: doc.id,
        docType: doc.docType,
      });
    });
    return this.detail(employeeId);
  }

  async removeIdentityDocument(employeeId: string, documentId: string): Promise<EmployeeDetail> {
    await this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, MANAGE);
      await this.ensureRestricted(tx, employeeId);
      const deleted = await tx.employeeIdentityDocument.deleteMany({
        where: { id: documentId, employeeId },
      });
      if (!deleted.count) throw new ResourceNotFoundError();
      await this.audit(tx, 'employee.identity_document_removed', employeeId, { documentId });
    });
    return this.detail(employeeId);
  }

  /** Valeur complète d'un numéro C3 : lecture JOURNALISÉE (PERM-10) */
  async revealIdentityDocument(
    employeeId: string,
    documentId: string,
  ): Promise<{ number: string }> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.ensureAccess(tx, employeeId, READ);
      await this.ensureRestricted(tx, employeeId);
      const doc = await tx.employeeIdentityDocument.findFirst({
        where: { id: documentId, employeeId },
      });
      if (!doc) throw new ResourceNotFoundError();
      const number = await this.cipher.decrypt(
        tx,
        actor.tenantId,
        doc.numberEnc,
        `identity-number:${doc.id}`,
      );
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'employee.sensitive_read',
        entityType: 'employee',
        entityId: employeeId,
        after: { field: 'identity_document.number', documentId, docType: doc.docType },
      });
      return { number };
    });
  }

  // -------------------------------------------------------------------------
  // Organigramme des personnes ; numérotation
  // -------------------------------------------------------------------------
  async unitMembers(orgUnitId: string, date: string): Promise<UnitMembers> {
    const day = toDate(date);
    return this.db.run(async (tx) => {
      const scope = await employeeWhere(tx, READ);
      if (!scope) return [];
      const rows = await tx.employeeAssignment.findMany({
        where: {
          AND: [
            currentAssignment(day),
            { orgUnitId },
            { employment: { employee: scope } },
            {
              employment: {
                hireDate: { lte: day },
                OR: [{ terminationDate: null }, { terminationDate: { gt: day } }],
              },
            },
          ],
        },
        select: {
          managerEmploymentId: true,
          job: { select: { id: true, code: true, labels: true } },
          employment: {
            select: { id: true, employee: { select: { id: true, personalInfo: this.names(day) } } },
          },
        },
      });
      return rows
        .map((r) => ({
          employeeId: r.employment.employee.id,
          employmentId: r.employment.id,
          displayName: displayName(r.employment.employee.personalInfo[0]),
          job: r.job ? { id: r.job.id, code: r.job.code, labels: labelsOf(r.job.labels) } : null,
          managerEmploymentId: r.managerEmploymentId,
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    });
  }

  async numberSettings(companyId: string): Promise<EmployeeNumberSettings> {
    return this.db.run(async (tx) => {
      const row = await tx.employeeNumberSequence.findUnique({
        where: { tenantId_companyId: { tenantId: currentTenantActor().tenantId, companyId } },
      });
      return {
        prefix: row?.prefix ?? '',
        padding: row?.padding ?? 6,
        nextValue: Number(row?.nextValue ?? 1),
      };
    });
  }

  async updateNumberSettings(
    companyId: string,
    input: EmployeeNumberSettings,
  ): Promise<EmployeeNumberSettings> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) {
        throw new ResourceNotFoundError();
      }
      const data = {
        prefix: input.prefix,
        padding: input.padding,
        nextValue: BigInt(input.nextValue),
        updatedBy: actor.userId,
      };
      await tx.employeeNumberSequence.upsert({
        where: { tenantId_companyId: { tenantId: actor.tenantId, companyId } },
        create: { tenantId: actor.tenantId, companyId, ...data },
        update: data,
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'employee.numbering_updated',
        entityType: 'company',
        entityId: companyId,
        after: input,
      });
      return input;
    });
  }
}
