import PDFDocument from 'pdfkit';
import { pdfSafe } from '../../core/pdf/pdf-safe.js';

/**
 * Rendu PDF d'une attestation (ADR-076) — fonction PURE : en-tête de la société (logo, raison
 * sociale, adresse, identifiants), titre, référence, texte rendu, lieu et date, signataire,
 * code de vérification. Polices standard (français, anglais).
 */
export interface AttestationDocument {
  language: 'fr' | 'en';
  company: { name: string; lines: string[]; logo?: Buffer | null; accent?: string | null };
  title: string;
  body: string;
  reference: string;
  /** Lieu et date de délivrance déjà formatés */
  place: string | null;
  issuedOn: string;
  signatoryName: string | null;
  signatoryTitle: string | null;
  verification: { code: string; url: string | null };
  issuedAt: Date;
}

const TEXT = {
  fr: {
    reference: 'Réf.',
    at: (place: string, date: string) => `Fait à ${place}, le ${date}`,
    on: (date: string) => `Fait le ${date}`,
    verify: 'Code de vérification',
    signature: 'Signature et cachet',
  },
  en: {
    reference: 'Ref.',
    at: (place: string, date: string) => `Issued in ${place}, on ${date}`,
    on: (date: string) => `Issued on ${date}`,
    verify: 'Verification code',
    signature: 'Signature and stamp',
  },
} as const;

const MARGIN = 56;
const PAGE_WIDTH = 595.28;
const CONTENT = PAGE_WIDTH - 2 * MARGIN;
const isColor = (v: string | null | undefined): v is string => !!v && /^#[0-9a-fA-F]{6}$/.test(v);

export function renderAttestationPdf(input: AttestationDocument): Promise<Buffer> {
  const t = TEXT[input.language];
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: {
      Title: pdfSafe(`${input.title} - ${input.reference}`),
      Author: pdfSafe(input.company.name),
      CreationDate: input.issuedAt,
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const accent = isColor(input.company.accent) ? input.company.accent : '#1e293b';

  // En-tête : logo, puis raison sociale et coordonnées
  let y = MARGIN;
  if (input.company.logo) {
    try {
      doc.image(input.company.logo, MARGIN, y, { fit: [120, 48] });
      y += 56;
    } catch {
      // Logo illisible : le document reste délivré sans lui
    }
  }
  doc.font('Helvetica-Bold').fontSize(12).fillColor(accent);
  doc.text(pdfSafe(input.company.name), MARGIN, y, { width: CONTENT });
  doc.font('Helvetica').fontSize(9).fillColor('#475569');
  for (const line of input.company.lines) doc.text(pdfSafe(line), { width: CONTENT });
  y = doc.y + 8;
  doc
    .moveTo(MARGIN, y)
    .lineTo(PAGE_WIDTH - MARGIN, y)
    .lineWidth(0.6)
    .strokeColor(accent)
    .stroke();

  doc.font('Helvetica').fontSize(9).fillColor('#475569');
  doc.text(pdfSafe(`${t.reference} ${input.reference}`), MARGIN, y + 10, {
    width: CONTENT,
    align: 'right',
  });

  // Titre
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a');
  doc.text(pdfSafe(input.title), MARGIN, y + 48, { width: CONTENT, align: 'center' });

  // Texte
  doc.moveDown(2);
  doc.font('Helvetica').fontSize(11).fillColor('#0f172a');
  for (const paragraph of input.body.split(/\n{2,}/)) {
    doc.text(pdfSafe(paragraph.trim()), { width: CONTENT, align: 'justify', lineGap: 3 });
    doc.moveDown(0.8);
  }

  // Lieu, date, signataire
  doc.moveDown(1.5);
  doc.text(
    pdfSafe(input.place ? t.at(input.place, input.issuedOn) : t.on(input.issuedOn)),
    MARGIN,
    doc.y,
    { width: CONTENT, align: 'right' },
  );
  doc.moveDown(1);
  if (input.signatoryName) {
    doc
      .font('Helvetica-Bold')
      .text(pdfSafe(input.signatoryName), { width: CONTENT, align: 'right' });
    doc.font('Helvetica');
  }
  if (input.signatoryTitle)
    doc.text(pdfSafe(input.signatoryTitle), { width: CONTENT, align: 'right' });
  doc
    .fontSize(9)
    .fillColor('#94a3b8')
    .text(pdfSafe(t.signature), { width: CONTENT, align: 'right' });

  // Pied de page : code de vérification
  const footer = `${t.verify} : ${input.verification.code}${input.verification.url ? ` — ${input.verification.url}` : ''}`;
  doc
    .fontSize(8)
    .fillColor('#64748b')
    .text(pdfSafe(footer), MARGIN, 800, { width: CONTENT, align: 'center', lineBreak: false });
  doc.end();
  return done;
}
