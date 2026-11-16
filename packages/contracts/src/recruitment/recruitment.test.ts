import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PIPELINE,
  averageScore,
  funnel,
  pipelineIssues,
  publicApplySchema,
  requisitionInputSchema,
  updateRecruitmentSettingsSchema,
} from './index.js';

describe('Recrutement', () => {
  it('contrôle le pipeline : codes uniques, une étape « embauché » en dernier', () => {
    expect(pipelineIssues(DEFAULT_PIPELINE)).toEqual([]);
    const [screening, hr, , offer, hired] = DEFAULT_PIPELINE;
    expect(pipelineIssues([screening!, screening!, hired!])).toContain('Duplicate stage codes');
    expect(pipelineIssues([hired!, screening!])).toContain('The HIRED stage comes last');
    expect(pipelineIssues([screening!, hr!, offer!])).toContain('Exactly one HIRED stage');
    expect(
      updateRecruitmentSettingsSchema.safeParse({ stages: [hired!, screening!] }).success,
    ).toBe(false);
    expect(updateRecruitmentSettingsSchema.safeParse({ retentionMonths: 0 }).success).toBe(false);
  });

  it('entonnoir : candidatures parvenues au moins à chaque étape', () => {
    expect(
      funnel(DEFAULT_PIPELINE, ['SCREENING', 'HR_INTERVIEW', 'OFFER', 'HIRED', null, 'SCREENING']),
    ).toEqual([5, 3, 2, 2, 1]);
    expect(funnel(DEFAULT_PIPELINE, ['INCONNU'])).toEqual([0, 0, 0, 0, 0]);
  });

  it('note moyenne des évaluations (1 à 5)', () => {
    expect(averageScore([{ a: 4, b: 5 }, { a: 3 }])).toBe(4);
    expect(averageScore([{ a: 4, b: 3 }])).toBe(3.5);
    expect(averageScore([])).toBeNull();
  });

  it('candidature en ligne : consentement obligatoire, champ piège vide', () => {
    const ok = { firstName: 'Sara', lastName: 'Alami', email: 'sara@example.com', consent: true };
    expect(publicApplySchema.safeParse(ok).success).toBe(true);
    expect(publicApplySchema.safeParse({ ...ok, consent: false }).success).toBe(false);
    expect(publicApplySchema.safeParse({ ...ok, website: 'http://spam' }).success).toBe(false);
    expect(publicApplySchema.safeParse({ ...ok, email: 'pas-un-email' }).success).toBe(false);
  });

  it('demande d’ouverture : fourchette de salaire cohérente', () => {
    const base = {
      title: 'Comptable',
      companyId: '0190f1d2-0000-7000-8000-000000000001',
      reason: 'CREATION',
      justification: 'Croissance de l’activité',
    };
    expect(
      requisitionInputSchema.safeParse({ ...base, salaryMin: 8000, salaryMax: 12000 }).success,
    ).toBe(true);
    expect(
      requisitionInputSchema.safeParse({ ...base, salaryMin: 12000, salaryMax: 8000 }).success,
    ).toBe(false);
  });
});
