import { describe, expect, it } from 'vitest';
import { type ReviewSection, missingAnswers, objectivesScore, templateIssues } from './index.js';

const fr = (v: string) => ({ fr: v });
const skill = '0190f1d2-0000-7000-8000-000000000001';
const sections: ReviewSection[] = [
  { key: 'objectifs', type: 'OBJECTIVES', labels: fr('Objectifs') },
  {
    key: 'bilan',
    type: 'QUESTIONS',
    labels: fr('Bilan'),
    answeredBy: 'SELF',
    questions: [{ key: 'global', type: 'RATING', labels: fr('Note'), required: true }],
  },
  {
    key: 'manager',
    type: 'QUESTIONS',
    labels: fr('Manager'),
    answeredBy: 'MANAGER',
    questions: [{ key: 'avis', type: 'TEXT', labels: fr('Avis'), required: true }],
  },
  {
    key: 'skills',
    type: 'SKILLS',
    labels: fr('Compétences'),
    skills: [{ skillId: skill, expectedLevel: 3 }],
  },
  { key: 'global', type: 'OVERALL', labels: fr('Appréciation') },
];

describe('Entretiens', () => {
  it('liste les réponses manquantes selon la partie (auto-évaluation ou manager)', () => {
    expect(missingAnswers(sections, 'SELF', {}, [])).toEqual(['bilan.global']);
    expect(missingAnswers(sections, 'SELF', { bilan: { questions: { global: 4 } } }, [])).toEqual(
      [],
    );
    expect(missingAnswers(sections, 'MANAGER', {}, ['o1'])).toEqual([
      'objectifs.o1',
      'manager.avis',
      `skills.${skill}`,
      'global.rating',
    ]);
    expect(
      missingAnswers(
        sections,
        'MANAGER',
        {
          objectifs: { objectives: { o1: { achievement: 0 } } },
          manager: { questions: { avis: 'Bien' } },
          skills: { skills: { [skill]: 2 } },
          global: { rating: 3 },
        },
        ['o1'],
      ),
    ).toEqual([]);
  });

  it('calcule la note des objectifs pondérée par les poids', () => {
    expect(objectivesScore([])).toBeNull();
    expect(
      objectivesScore([
        { weight: 60, achievement: 100 },
        { weight: 40, achievement: 50 },
      ]),
    ).toBe(80);
    expect(
      objectivesScore([
        { weight: 50, achievement: null },
        { weight: 50, achievement: 120 },
      ]),
    ).toBe(120);
  });

  it('refuse une grille incohérente', () => {
    expect(templateIssues(sections)).toEqual([]);
    expect(
      templateIssues([
        { key: 'a', type: 'OVERALL', labels: fr('A') },
        { key: 'a', type: 'OVERALL', labels: fr('B') },
      ]),
    ).toEqual(['Duplicate section keys', 'Only one OVERALL section']);
  });
});
