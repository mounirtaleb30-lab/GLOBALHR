import { DEFAULT_ATTESTATION } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { renderAttestationPdf } from './attestation-pdf.js';

describe('Attestation de formation (PDF)', () => {
  it('produit un PDF à partir du texte du client (variables remplacées)', async () => {
    const pdf = await renderAttestationPdf({
      settings: { ...DEFAULT_ATTESTATION, signatoryName: 'Nadia Benali', city: 'Casablanca' },
      companyName: 'Atlas Maroc',
      identifiers: [{ label: "N° d'immatriculation", value: 'RC-1' }],
      employeeName: 'Sara Alami',
      courseTitle: 'Management',
      providerName: null,
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      hours: 21,
      issuedAt: new Date('2026-12-04T00:00:00Z'),
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
