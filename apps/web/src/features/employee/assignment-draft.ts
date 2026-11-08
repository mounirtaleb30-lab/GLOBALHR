import type { EmploymentDto } from '@ghr/contracts';

/** Brouillon de situation d'affectation (valeurs de formulaire : '' = aucun) */
export interface AssignmentDraft {
  orgUnitId: string;
  establishmentId: string;
  managerEmploymentId: string;
  costCenterId: string;
  jobId: string;
  fte: string;
}

export const emptyAssignment = (): AssignmentDraft => ({
  orgUnitId: '',
  establishmentId: '',
  managerEmploymentId: '',
  costCenterId: '',
  jobId: '',
  fte: '1',
});

/** Situation en vigueur à la date (ou la dernière connue) sous forme de brouillon */
export function draftAt(
  employment: Pick<EmploymentDto, 'assignments'>,
  day: string,
): AssignmentDraft {
  const a =
    employment.assignments.find((x) => x.validFrom <= day && (!x.validTo || day < x.validTo)) ??
    employment.assignments.at(-1);
  return {
    orgUnitId: a?.orgUnit?.id ?? '',
    establishmentId: a?.establishment?.id ?? '',
    managerEmploymentId: a?.manager?.employmentId ?? '',
    costCenterId: a?.costCenter?.id ?? '',
    jobId: a?.job?.id ?? '',
    fte: String(a?.fte ?? 1),
  };
}

const REFERENCE_KEYS = [
  'orgUnitId',
  'establishmentId',
  'managerEmploymentId',
  'costCenterId',
  'jobId',
] as const;

/** Seuls les champs modifiés par rapport à la situation de référence ('' → null : retrait) */
export function assignmentChanges(draft: AssignmentDraft, base: AssignmentDraft) {
  return {
    ...Object.fromEntries(
      REFERENCE_KEYS.filter((k) => draft[k] !== base[k]).map((k) => [k, draft[k] || null]),
    ),
    ...(Number(draft.fte) !== Number(base.fte) ? { fte: Number(draft.fte) } : {}),
  } as Partial<Record<(typeof REFERENCE_KEYS)[number], string | null>> & { fte?: number };
}
