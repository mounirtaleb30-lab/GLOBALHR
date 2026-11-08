import type { AssignmentDto } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { assignmentChanges, draftAt, emptyAssignment } from './assignment-draft';

const ref = (id: string) => ({ id, code: id, labels: { fr: id } });
const assignment = (
  validFrom: string,
  validTo: string | null,
  unit: string,
  fte = 1,
): AssignmentDto => ({
  id: `${unit}-${validFrom}`,
  validFrom,
  validTo,
  orgUnit: ref(unit),
  establishment: null,
  costCenter: null,
  job: null,
  manager: null,
  fte,
});

// RH jusqu'au 01/06 (exclu), puis FIN à 80 %
const employment = {
  assignments: [
    assignment('2026-01-01', '2026-06-01', 'RH'),
    assignment('2026-06-01', null, 'FIN', 0.8),
  ],
};

describe('draftAt', () => {
  it('reprend la situation en vigueur à la date (bornes [début, fin))', () => {
    expect(draftAt(employment, '2026-05-31')).toMatchObject({ orgUnitId: 'RH', fte: '1' });
    expect(draftAt(employment, '2026-06-01')).toMatchObject({ orgUnitId: 'FIN', fte: '0.8' });
  });

  it('reprend la dernière situation connue hors période, et un brouillon vide sans affectation', () => {
    expect(draftAt(employment, '2025-01-01').orgUnitId).toBe('FIN');
    expect(draftAt({ assignments: [] }, '2026-01-01')).toEqual(emptyAssignment());
  });
});

describe('assignmentChanges', () => {
  const base = draftAt(employment, '2026-07-01');

  it('ne retient que les champs modifiés', () => {
    expect(assignmentChanges(base, base)).toEqual({});
    expect(assignmentChanges({ ...base, orgUnitId: 'RH' }, base)).toEqual({ orgUnitId: 'RH' });
  });

  it('traduit un champ vidé en retrait (null) et compare le temps de travail en nombre', () => {
    expect(assignmentChanges({ ...base, orgUnitId: '' }, base)).toEqual({ orgUnitId: null });
    expect(assignmentChanges({ ...base, fte: '0.80' }, base)).toEqual({});
    expect(assignmentChanges({ ...base, fte: '0.5' }, base)).toEqual({ fte: 0.5 });
  });
});
