import { describe, expect, it } from 'vitest';
import {
  answerIssues,
  courseInputSchema,
  questionnaireInputSchema,
  trainingRequestInputSchema,
  type Question,
} from './index.js';

const fr = (v: string) => ({ fr: v });
const questions: Question[] = [
  { key: 'global', type: 'RATING', labels: fr('Note'), required: true },
  { key: 'useful', type: 'YES_NO', labels: fr('Utile'), required: true },
  {
    key: 'transfer',
    type: 'CHOICE',
    labels: fr('Pratique'),
    required: false,
    choices: [
      { value: 'OUI', labels: fr('Oui') },
      { value: 'NON', labels: fr('Non') },
    ],
  },
  { key: 'remarks', type: 'TEXT', labels: fr('Remarques'), required: false },
];

describe('Évaluations de formation', () => {
  it('contrôle les réponses : obligatoires, types, choix connus, questions inconnues', () => {
    expect(answerIssues(questions, { global: 4, useful: true })).toEqual([]);
    expect(
      answerIssues(questions, { global: 4, useful: false, transfer: 'NON', remarks: 'ok' }),
    ).toEqual([]);
    expect(answerIssues(questions, { useful: 'oui', transfer: 'PEUT-ETRE', extra: 1 })).toEqual([
      { key: 'extra', code: 'UNKNOWN' },
      { key: 'global', code: 'REQUIRED' },
      { key: 'useful', code: 'INVALID' },
      { key: 'transfer', code: 'INVALID' },
    ]);
    expect(answerIssues(questions, { global: 6, useful: true })).toEqual([
      { key: 'global', code: 'INVALID' },
    ]);
  });

  it('refuse un questionnaire mal formé (clés en double, choix manquants)', () => {
    const base = { code: 'Q1', labels: fr('Q'), kind: 'HOT', respondent: 'PARTICIPANT' };
    expect(
      questionnaireInputSchema.safeParse({
        ...base,
        questions: [
          { key: 'a', type: 'TEXT', labels: fr('A') },
          { key: 'a', type: 'TEXT', labels: fr('B') },
        ],
      }).success,
    ).toBe(false);
    expect(
      questionnaireInputSchema.safeParse({
        ...base,
        questions: [
          { key: 'a', type: 'CHOICE', labels: fr('A'), choices: [{ value: 'X', labels: fr('X') }] },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('Catalogue et demandes', () => {
  it('coût indicatif et devise ensemble ; formation du catalogue ou intitulé', () => {
    const course = { code: 'C1', title: 'Excel', modality: 'REMOTE', durationHours: 7 };
    expect(courseInputSchema.safeParse(course).success).toBe(true);
    expect(courseInputSchema.safeParse({ ...course, indicativeCost: 100 }).success).toBe(false);
    expect(
      courseInputSchema.safeParse({ ...course, indicativeCost: 100, currencyCode: 'MAD' }).success,
    ).toBe(true);
    const id = '0190f1d2-0000-7000-8000-000000000001';
    expect(trainingRequestInputSchema.safeParse({ employmentId: id, reasonId: id }).success).toBe(
      false,
    );
    expect(
      trainingRequestInputSchema.safeParse({ employmentId: id, reasonId: id, title: 'Excel' })
        .success,
    ).toBe(true);
  });
});
