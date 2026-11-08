import {
  type ContractDto,
  type EmployeeDocumentDto,
  type MovementDto,
  OFFBOARDING_TASKS,
  type TerminationDto,
} from '@ghr/contracts';
import type { Prisma } from '@ghr/database';

const toIso = (d: Date) => d.toISOString().slice(0, 10);
const toIsoOrNull = (d: Date | null) => (d ? toIso(d) : null);
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;

type DocumentRow = Prisma.EmployeeDocumentGetPayload<{
  include: { documentType: true; file: true };
}>;

/** Document du dossier (métadonnées ; le contenu se télécharge séparément) */
export function toDocumentDto(
  d: DocumentRow,
  names: ReadonlyMap<string, string>,
): EmployeeDocumentDto {
  return {
    id: d.id,
    type: {
      id: d.documentType.id,
      code: d.documentType.code,
      labels: labelsOf(d.documentType.labels),
    },
    title: d.title,
    confidentiality: d.confidentiality as EmployeeDocumentDto['confidentiality'],
    expiresOn: toIsoOrNull(d.expiresOn),
    file: {
      name: d.file.originalName,
      mimeType: d.file.mimeType as EmployeeDocumentDto['file']['mimeType'],
      size: d.file.size,
      scanStatus: d.file.scanStatus,
    },
    createdAt: d.createdAt.toISOString(),
    createdBy: d.createdBy ? (names.get(d.createdBy) ?? null) : null,
  };
}

export const contractInclude = {
  contractType: true,
  amendments: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.EmployeeContractInclude;
type ContractRow = Prisma.EmployeeContractGetPayload<{ include: typeof contractInclude }>;

export function contractStatus(
  c: { status: string; startDate: Date; endDate: Date | null },
  day: Date,
): ContractDto['status'] {
  if (c.status === 'CANCELLED') return 'CANCELLED';
  if (c.startDate > day) return 'UPCOMING';
  if (c.endDate && c.endDate <= day) return 'ENDED';
  return 'ACTIVE';
}

export const toContractType = (t: ContractRow['contractType']) => ({
  id: t.id,
  code: t.code,
  labels: labelsOf(t.labels),
  isFixedTerm: t.isFixedTerm,
  isActive: t.isActive,
});

export function toContractDto(c: ContractRow, day: Date): ContractDto {
  return {
    id: c.id,
    employmentId: c.employmentId,
    type: toContractType(c.contractType),
    reference: c.reference,
    startDate: toIso(c.startDate),
    endDate: toIsoOrNull(c.endDate),
    probationEndDate: toIsoOrNull(c.probationEndDate),
    status: contractStatus(c, day),
    renewedFromId: c.renewedFromId,
    amendments: c.amendments.map((a) => ({
      id: a.id,
      kind: a.kind,
      effectiveDate: toIso(a.effectiveDate),
      description: a.description,
      previousValue: a.previousValue,
      newValue: a.newValue,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export const terminationInclude = {
  reason: true,
  tasks: true,
} satisfies Prisma.EmployeeTerminationInclude;
type TerminationRow = Prisma.EmployeeTerminationGetPayload<{ include: typeof terminationInclude }>;

export function toTerminationDto(
  t: TerminationRow,
  day: Date,
  names: ReadonlyMap<string, string>,
): TerminationDto {
  return {
    id: t.id,
    reason: {
      id: t.reason.id,
      code: t.reason.code,
      labels: labelsOf(t.reason.labels),
      countryCode: t.reason.countryCode,
      isActive: t.reason.isActive,
    },
    noticeDate: toIsoOrNull(t.noticeDate),
    lastWorkingDay: toIso(t.lastWorkingDay),
    terminationDate: toIso(t.terminationDate),
    rehireEligible: t.rehireEligible,
    comment: t.comment,
    status:
      t.status === 'CANCELLED' ? 'CANCELLED' : t.terminationDate <= day ? 'COMPLETED' : 'PLANNED',
    accessDisabledAt: t.accessDisabledAt?.toISOString() ?? null,
    tasks: OFFBOARDING_TASKS.map((code) => {
      const task = t.tasks.find((x) => x.code === code);
      return {
        code,
        doneAt: task?.doneAt?.toISOString() ?? null,
        doneBy: task?.doneBy ? (names.get(task.doneBy) ?? null) : null,
      };
    }),
  };
}

type MovementRow = Prisma.EmployeeMovementGetPayload<object>;

export function toMovementDto(
  m: MovementRow,
  employee: { id: string; displayName: string },
  names: ReadonlyMap<string, string>,
): MovementDto {
  return {
    id: m.id,
    employmentId: m.employmentId,
    employee,
    kind: m.kind,
    effectiveDate: toIso(m.effectiveDate),
    reason: m.reason,
    changes: m.changeSet as Record<string, unknown>,
    status: m.status,
    requestedBy: m.requestedBy ? (names.get(m.requestedBy) ?? null) : null,
    requestedById: m.requestedBy,
    workflowInstanceId: m.workflowInstanceId,
    failureReason: m.failureReason,
    createdAt: m.createdAt.toISOString(),
    appliedAt: m.appliedAt?.toISOString() ?? null,
  };
}
