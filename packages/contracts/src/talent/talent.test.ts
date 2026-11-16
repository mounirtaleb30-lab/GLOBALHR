import { describe, expect, it } from 'vitest';
import type { Question } from '../training/index.js';
import {
  aggregateFeedback,
  isHighPotential,
  nineBox,
  performanceFromRating,
  positionRisk,
  potentialFromCriteria,
  proposeAssessmentSchema,
  updateTalentSettingsSchema,
} from './index.js';

describe('Matrice 9 cases', () => {
  it('numérote les cases de 1 (bas-gauche) à 9 (haut-droite) et repère les hauts potentiels', () => {
    expect(nineBox(1, 1)).toBe(1);
    expect(nineBox(3, 1)).toBe(3);
    expect(nineBox(1, 3)).toBe(7);
    expect(nineBox(3, 3)).toBe(9);
    expect(nineBox(3, 2)).toBe(6);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].filter(isHighPotential)).toEqual([6, 8, 9]);
    expect(isHighPotential(null)).toBe(false);
  });

  it('déduit la performance de l’appréciation et le potentiel des critères', () => {
    expect([1, 2, 3, 4, 5].map(performanceFromRating)).toEqual([1, 1, 2, 3, 3]);
    expect(performanceFromRating(null)).toBeNull();
    expect(potentialFromCriteria([3, 3, 2, 3])).toBe(3);
    expect(potentialFromCriteria([1, 2, 2, 1])).toBe(2); // 1,5 arrondi
    expect(potentialFromCriteria([1, 1, 1, 2])).toBe(1);
    expect(potentialFromCriteria([])).toBeNull();
  });

  it('exige une justification pour ajuster la performance proposée', () => {
    const base = { criteriaScores: { ability: 2 }, flightRisk: 'LOW', departureImpact: 'HIGH' };
    expect(proposeAssessmentSchema.safeParse(base).success).toBe(true);
    expect(proposeAssessmentSchema.safeParse({ ...base, performanceOverride: 3 }).success).toBe(
      false,
    );
    expect(
      proposeAssessmentSchema.safeParse({
        ...base,
        performanceOverride: 3,
        overrideReason: 'Résultats exceptionnels depuis l’entretien',
      }).success,
    ).toBe(true);
    expect(
      proposeAssessmentSchema.safeParse({ ...base, criteriaScores: { ability: 4 } }).success,
    ).toBe(false);
  });

  it('refuse des critères en double ou tous inactifs', () => {
    const c = (key: string, isActive = true) => ({ key, labels: { fr: key }, isActive });
    expect(updateTalentSettingsSchema.safeParse({ criteria: [c('a'), c('a')] }).success).toBe(
      false,
    );
    expect(updateTalentSettingsSchema.safeParse({ criteria: [c('a', false)] }).success).toBe(false);
    expect(
      updateTalentSettingsSchema.safeParse({ criteria: [c('a'), c('b', false)] }).success,
    ).toBe(true);
  });
});

describe('Carte des risques des postes', () => {
  it('combine vacance, risque de départ du titulaire et profondeur du vivier', () => {
    const r = (vacant: boolean, flightRisk: 'LOW' | 'MEDIUM' | 'HIGH' | null, now = 0, soon = 0) =>
      positionRisk({ vacant, flightRisk, readyNow: now, readySoon: soon });
    expect(r(true, null)).toBe('HIGH');
    expect(r(true, null, 1)).toBe('MEDIUM');
    expect(r(false, 'HIGH', 0, 2)).toBe('HIGH');
    expect(r(false, 'HIGH', 1)).toBe('MEDIUM');
    expect(r(false, 'MEDIUM')).toBe('MEDIUM');
    expect(r(false, 'MEDIUM', 1)).toBe('LOW');
    expect(r(false, 'LOW')).toBe('MEDIUM');
    expect(r(false, null, 0, 1)).toBe('LOW');
  });
});

describe('Feedback 360° anonymisé', () => {
  const questions: Question[] = [
    { key: 'listen', type: 'RATING', labels: { fr: 'Écoute' }, required: true },
    { key: 'trust', type: 'YES_NO', labels: { fr: 'Confiance' }, required: true },
    { key: 'tip', type: 'TEXT', labels: { fr: 'Conseil' }, required: false },
  ];
  const r = (
    relationship: 'SELF' | 'MANAGER' | 'PEER' | 'DIRECT_REPORT',
    listen: number,
    tip?: string,
  ) => ({
    relationship,
    answers: { listen, trust: listen >= 3, ...(tip ? { tip } : {}) },
  });

  it('affiche soi et le manager, regroupe les petits groupes, masque sous le seuil', () => {
    const result = aggregateFeedback(
      questions,
      [
        r('SELF', 5, 'Moi'),
        r('MANAGER', 3),
        r('PEER', 4, 'Zèle'),
        r('PEER', 2, 'Clarté'),
        r('DIRECT_REPORT', 5),
      ],
      3,
    );
    expect(result.groups.map((g) => [g.relationship, g.respondents])).toEqual([
      ['SELF', 1],
      ['MANAGER', 1],
      ['OTHERS', 3], // 2 pairs + 1 collaborateur : regroupés pour atteindre le seuil
    ]);
    const others = result.groups.find((g) => g.relationship === 'OTHERS')!;
    expect(others.ratings['listen']).toBe(3.7);
    expect(others.choices['trust']).toEqual({ true: 2, false: 1 });
    expect(others.comments['tip']).toEqual(['Clarté', 'Zèle']); // ordre alphabétique
    expect(result.hiddenRespondents).toBe(0);
    expect(result.overall['listen']).toBe(3.5); // hors auto-évaluation
  });

  it('ne restitue rien d’un groupe trop petit, même regroupé', () => {
    const result = aggregateFeedback(
      questions,
      [r('MANAGER', 4), r('PEER', 1, 'Identifiable'), r('DIRECT_REPORT', 2)],
      3,
    );
    expect(result.groups.map((g) => g.relationship)).toEqual(['MANAGER']);
    expect(result.hiddenRespondents).toBe(2);
    expect(JSON.stringify(result)).not.toContain('Identifiable');
    expect(result.overall['listen']).toBe(4);
  });

  it('affiche un groupe qui atteint seul le seuil', () => {
    const result = aggregateFeedback(questions, [r('PEER', 4), r('PEER', 5), r('PEER', 3)], 3);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toMatchObject({ relationship: 'PEER', respondents: 3 });
    expect(result.groups[0]!.ratings['listen']).toBe(4);
  });
});
