import type { CustomFieldDto } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { formIssues } from './builder.service.js';

const field = (
  key: string,
  fieldType: CustomFieldDto['fieldType'],
  extra: Partial<CustomFieldDto> = {},
): CustomFieldDto => ({
  id: '00000000-0000-4000-8000-000000000001',
  entityType: 'USER',
  key,
  labels: { fr: key },
  fieldType,
  options: {},
  sensitivity: 'C1',
  isRequired: false,
  isActive: true,
  position: 0,
  ...extra,
});

const fields = [
  field('cadre', 'BOOLEAN'),
  field('niveau', 'TEXT'),
  field('requis', 'TEXT', { isRequired: true }),
  field('archive', 'TEXT', { isActive: false }),
];
const L = { fr: 'Section' };

describe('formIssues (contrôle de la mise en page avant publication)', () => {
  it('ne signale rien pour une mise en page cohérente', () => {
    expect(
      formIssues(
        {
          sections: [
            { key: 'main', labels: L, fields: ['requis', 'cadre'] },
            { key: 'cadres', labels: L, fields: ['niveau'], visibleWhen: 'cadre == true' },
          ],
        },
        fields,
      ),
    ).toEqual([]);
  });

  it('signale champs inconnus ou archivés, doublons et sections en double', () => {
    const codes = formIssues(
      {
        sections: [
          { key: 'main', labels: L, fields: ['requis', 'archive', 'fantome', 'cadre'] },
          { key: 'main', labels: L, fields: ['cadre'] },
        ],
      },
      fields,
    ).map((i) => `${i.code}:${i.detail ?? i.sectionKey}`);
    expect(codes).toEqual([
      'UNKNOWN_FIELD:archive',
      'UNKNOWN_FIELD:fantome',
      'DUPLICATE_SECTION:main',
      'DUPLICATE_FIELD:cadre',
    ]);
  });

  it('refuse une condition invalide et un champ obligatoire masquable ou non placé', () => {
    const issues = formIssues(
      {
        sections: [
          { key: 'a', labels: L, fields: ['cadre'], visibleWhen: 'niveau > 3' },
          { key: 'b', labels: L, fields: ['requis'], visibleWhen: 'cadre' },
        ],
      },
      fields,
    );
    expect(issues).toEqual([
      { code: 'INVALID_CONDITION', sectionKey: 'a', detail: 'TYPE_MISMATCH' },
      { code: 'MISSING_REQUIRED', sectionKey: 'b', detail: 'requis' },
    ]);
    expect(formIssues({ sections: [] }, fields)).toEqual([
      { code: 'MISSING_REQUIRED', detail: 'requis' },
    ]);
  });
});
