import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DUE_RULES,
  DEFAULT_PREESTABLISHED_LAYOUT,
  dueDate,
  parsePreestablished,
  prepareDeclarationSchema,
  reconcilePreestablished,
} from './declarations.js';
import {
  STANDARD_ATTESTATIONS,
  attestationSensitivity,
  attestationTemplateInputSchema,
  renderAttestationText,
  unknownAttestationVariables,
} from '../employee/attestations.js';

/** Ligne « assuré » du préétabli (structure indicative : type, affiliation, période, n°, nom) */
const insured = (number: string, name: string) =>
  `B02${'1234567'}${'202610'}${number.padStart(9, '0')}${name.padEnd(60)}`.padEnd(260);

describe('déclarations — échéances', () => {
  it('CNSS le 10 du mois suivant, IR à la fin du mois suivant, 9421 fin février', () => {
    expect(dueDate('CNSS_MONTHLY', '2026-10', DEFAULT_DUE_RULES.CNSS_MONTHLY)).toBe('2026-11-10');
    expect(dueDate('IR_MONTHLY', '2026-10', DEFAULT_DUE_RULES.IR_MONTHLY)).toBe('2026-11-30');
    expect(dueDate('CNSS_MONTHLY', '2026-12', DEFAULT_DUE_RULES.CNSS_MONTHLY)).toBe('2027-01-10');
    expect(dueDate('IR_ANNUAL', '2026', DEFAULT_DUE_RULES.IR_ANNUAL)).toBe('2027-02-28');
    expect(dueDate('IR_ANNUAL', '2027', DEFAULT_DUE_RULES.IR_ANNUAL)).toBe('2028-02-29');
  });

  it('période : mois pour les mensuelles, année pour la 9421', () => {
    const company = '01900000-0000-7000-8000-000000000000';
    expect(
      prepareDeclarationSchema.safeParse({ companyId: company, type: 'IR_ANNUAL', period: '2026' })
        .success,
    ).toBe(true);
    expect(
      prepareDeclarationSchema.safeParse({
        companyId: company,
        type: 'CNSS_MONTHLY',
        period: '2026',
      }).success,
    ).toBe(false);
  });
});

describe('déclarations — fichier préétabli de la CNSS', () => {
  const text = [
    `B00${'1234567'}202610`.padEnd(260),
    insured('101', 'ALAOUI AMINA'),
    insured('202', 'BENANI  BILAL'),
    insured('303', 'CHERKAOUI CHADI'),
    '',
    `B03${'1234567'}202610`.padEnd(260),
  ].join('\r\n');

  it('lit les assurés selon la structure paramétrée, ignore les autres enregistrements', () => {
    const { entries, ignored } = parsePreestablished(text, DEFAULT_PREESTABLISHED_LAYOUT);
    expect(entries).toEqual([
      { number: '101', name: 'ALAOUI AMINA' },
      { number: '202', name: 'BENANI BILAL' },
      { number: '303', name: 'CHERKAOUI CHADI' },
    ]);
    expect(ignored).toBe(2);
  });

  it('rapproche : présents, entrants non listés, sortants non payés, immatriculations manquantes', () => {
    const { entries } = parsePreestablished(text, DEFAULT_PREESTABLISHED_LAYOUT);
    const r = reconcilePreestablished(entries, [
      { employeeNumber: '1', displayName: 'Amina', number: '000101' },
      { employeeNumber: '2', displayName: 'Bilal', number: '202' },
      { employeeNumber: '4', displayName: 'Dounia', number: '404' },
      { employeeNumber: '5', displayName: 'Ely', number: null },
    ]);
    expect(r.matched.map((p) => p.employeeNumber)).toEqual(['1', '2']);
    expect(r.notListed.map((p) => p.employeeNumber)).toEqual(['4']);
    expect(r.missingNumber.map((p) => p.employeeNumber)).toEqual(['5']);
    expect(r.notPaid).toEqual([{ number: '303', name: 'CHERKAOUI CHADI' }]);
  });
});

describe('attestations — modèles et rendu', () => {
  it('remplace les variables, sections conditionnelles, valeur absente « — »', () => {
    const text =
      'Je soussigné {{company.name}}{{#company.registration}} (RC {{company.registration}}){{/company.registration}} : {{employee.fullName}}, {{job.title}}.';
    expect(
      renderAttestationText(text, {
        'company.name': 'MA01 SA',
        'company.registration': '12345',
        'employee.fullName': 'Amina Alaoui',
      }),
    ).toBe('Je soussigné MA01 SA (RC 12345) : Amina Alaoui, —.');
    expect(renderAttestationText(text, { 'company.name': 'X' })).toBe('Je soussigné X : —, —.');
  });

  it('variables inconnues refusées ; sensibilité selon les données citées', () => {
    expect(unknownAttestationVariables('{{employee.fullName}} {{employee.salaire}}')).toEqual([
      'employee.salaire',
    ]);
    expect(attestationSensitivity(['{{employee.fullName}}'])).toBe('C1');
    expect(attestationSensitivity(['{{employee.birthDate}}'])).toBe('C2');
    expect(attestationSensitivity(['{{employee.fullName}} {{salary.base}}'])).toBe('C3');
    const bad = attestationTemplateInputSchema.safeParse({
      code: 'X1',
      labels: { fr: 'X' },
      category: 'OTHER',
      bodies: { fr: { title: 'Titre', body: 'Bonjour {{inconnu.champ}} tout le monde' } },
    });
    expect(bad.success).toBe(false);
  });

  it('modèles standard valides, attestation de travail sans donnée confidentielle', () => {
    for (const t of STANDARD_ATTESTATIONS)
      expect(attestationTemplateInputSchema.safeParse(t).success, t.code).toBe(true);
    const work = STANDARD_ATTESTATIONS.find((t) => t.code === 'WORK_CERTIFICATE')!;
    expect(attestationSensitivity([work.bodies.fr.body])).toBe('C1');
    const salary = STANDARD_ATTESTATIONS.find((t) => t.code === 'SALARY_CERTIFICATE')!;
    expect(attestationSensitivity([salary.bodies.fr.body])).toBe('C3');
  });
});
