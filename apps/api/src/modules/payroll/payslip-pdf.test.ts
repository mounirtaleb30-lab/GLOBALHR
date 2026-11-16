import { DEFAULT_PAYSLIP_SETTINGS, type PayslipTemplateSettings } from '@ghr/contracts';
import {
  MOROCCO_PACK,
  calculatePayroll,
  packDefinition,
  preparePayroll,
} from '@ghr/payroll-engine';
import { describe, expect, it } from 'vitest';
import { type PayslipDocument, pdfSafe, renderPayslipPdf } from './payslip-pdf.js';

/** Cas de référence n° 7 (aucune donnée réelle) */
function document(settings: Partial<PayslipTemplateSettings> = {}, logo?: Buffer): PayslipDocument {
  const prepared = preparePayroll(packDefinition(MOROCCO_PACK));
  const result = calculatePayroll(prepared, {
    BASE_SALARY: '8000',
    SENIORITY_YEARS: 6,
    DEPENDENTS: 2,
    TRANSPORT_ALLOWANCE: '600',
    MEAL_ALLOWANCE: '1000',
    BENEFIT_IN_KIND: '300',
  });
  const meta = new Map(MOROCCO_PACK.components.map((c) => [c.code, c]));
  return {
    settings: { ...DEFAULT_PAYSLIP_SETTINGS, ...settings },
    employer: { legalName: 'Atlas Maroc SA', identifiers: [{ label: 'ICE', value: '0012' }], logo },
    employee: { displayName: 'Yasmine Idrissi', fields: [{ label: 'Matricule', value: '000001' }] },
    period: '2026-10',
    currency: 'MAD',
    lines: result.lines.map((l) => ({
      ...l,
      label: meta.get(l.code)?.label ?? { fr: l.code, en: l.code, ar: l.code },
      legalReference: null,
    })),
    totals: result.totals,
    cumulatives: { year: 2026, totals: result.totals },
    issuedAt: new Date('2026-11-01T00:00:00Z'),
  };
}

const isPdf = (buffer: Buffer) => buffer.subarray(0, 5).toString() === '%PDF-';

describe('rendu du bulletin PDF', () => {
  it('produit un PDF avec les réglages par défaut, puis avec chaque option inversée', async () => {
    expect(isPdf(await renderPayslipPdf(document()))).toBe(true);
    const variant = await renderPayslipPdf(
      document({
        language: 'en',
        showBases: false,
        showZeroLines: true,
        showInformationLines: false,
        showEmployerContributions: false,
        showCumulatives: false,
        showLogo: false,
        hiddenComponents: ['SENIORITY', 'INCOME_TAX'],
        legalMentions: 'Keep this payslip without time limit.',
        footer: 'Footer',
      }),
    );
    expect(isPdf(variant)).toBe(true);
  });

  it('un logo illisible n’empêche pas l’édition ; filigrane accepté', async () => {
    const pdf = await renderPayslipPdf({
      ...document({}, Buffer.from('pas une image')),
      watermark: 'PROVISOIRE',
    });
    expect(isPdf(pdf)).toBe(true);
  });

  it('est déterministe pour une même date d’édition', async () => {
    const a = await renderPayslipPdf(document());
    const b = await renderPayslipPdf(document());
    expect(a.equals(b)).toBe(true);
  });

  it('remplace les caractères hors du jeu des polices standard', () => {
    expect(pdfSafe('Prime d’ancienneté — 8 000,00 €')).toBe('Prime d’ancienneté — 8 000,00 €');
    expect(pdfSafe('منحة')).toBe('????');
    // Espace fine insécable (séparateur de milliers fr) → espace insécable
    expect(pdfSafe('8 000')).toBe('8 000');
  });
});
