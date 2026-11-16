import PDFDocument from 'pdfkit';
import { pdfSafe } from '../../core/pdf/pdf-safe.js';

/**
 * Promesse d'embauche (ADR-072) — fonction PURE. Polices standard (jeu WinAnsi : français,
 * anglais) ; les caractères hors jeu sont remplacés.
 */
export interface OfferDocument {
  companyName: string;
  candidateName: string;
  positionTitle: string;
  startDate: string;
  salary: number;
  currencyCode: string;
  contractLabel: string | null;
  probationEndDate: string | null;
  conditions: string | null;
  location: string | null;
  reference: string;
  issuedAt: Date;
  accent?: string | null;
}

const MARGIN = 60;
const PAGE_WIDTH = 595.28;
const CONTENT = PAGE_WIDTH - 2 * MARGIN;
const frDate = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso.slice(0, 10)}T00:00:00Z`),
  );

export function renderOfferPdf(input: OfferDocument): Promise<Buffer> {
  const accent = input.accent && /^#[0-9a-f]{6}$/i.test(input.accent) ? input.accent : '#0f766e';
  const money = new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(input.salary);
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: {
      Title: pdfSafe(`Promesse d'embauche - ${input.candidateName}`),
      Producer: 'GLOBAL HR PLATFORM',
      CreationDate: input.issuedAt,
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#111827')
    .text(pdfSafe(input.companyName), MARGIN, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#5b6578')
    .text(pdfSafe(`Réf. ${input.reference}`));
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor('#111827')
    .text(pdfSafe(input.candidateName), MARGIN + CONTENT / 2, MARGIN + 60, { width: CONTENT / 2 });

  let y = 180;
  doc.rect(MARGIN, y, CONTENT, 3).fill(accent);
  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .fillColor('#111827')
    .text(pdfSafe("PROMESSE D'EMBAUCHE"), MARGIN, y + 20, { width: CONTENT, align: 'center' });

  const lines = [
    `Madame, Monsieur ${input.candidateName},`,
    '',
    `Nous avons le plaisir de vous confirmer notre proposition d'engagement au poste de ${input.positionTitle}${input.location ? `, à ${input.location}` : ''}, selon les conditions suivantes :`,
  ];
  doc.font('Helvetica').fontSize(11).fillColor('#111827');
  doc.text(pdfSafe(lines.join('\n')), MARGIN, y + 70, {
    width: CONTENT,
    align: 'justify',
    lineGap: 4,
  });

  const terms: [string, string][] = [
    ["Date d'entrée", frDate(input.startDate)],
    ['Rémunération brute mensuelle', `${money} ${input.currencyCode}`],
    ...(input.contractLabel ? ([['Contrat', input.contractLabel]] as [string, string][]) : []),
    ...(input.probationEndDate
      ? ([["Fin de la période d'essai", frDate(input.probationEndDate)]] as [string, string][])
      : []),
  ];
  y = doc.y + 16;
  for (const [label, value] of terms) {
    doc.font('Helvetica-Bold').text(pdfSafe(label), MARGIN + 10, y, { width: 210 });
    doc.font('Helvetica').text(pdfSafe(value), MARGIN + 230, y, { width: CONTENT - 230 });
    y = doc.y + 6;
  }
  if (input.conditions) {
    doc
      .font('Helvetica')
      .text(pdfSafe(input.conditions), MARGIN, y + 8, {
        width: CONTENT,
        align: 'justify',
        lineGap: 4,
      });
    y = doc.y;
  }
  doc.text(
    pdfSafe(
      "Cette promesse vaut engagement sous réserve de votre acceptation écrite et des formalités légales préalables à l'embauche.",
    ),
    MARGIN,
    y + 16,
    { width: CONTENT, align: 'justify', lineGap: 4 },
  );
  y = Math.max(doc.y + 40, 600);
  doc.text(pdfSafe(`Fait le ${frDate(input.issuedAt.toISOString())}`), MARGIN, y, {
    width: CONTENT / 2,
  });
  doc
    .font('Helvetica-Bold')
    .text(pdfSafe("Pour l'employeur"), MARGIN, y + 30, { width: CONTENT / 2 });
  doc.text(pdfSafe('Bon pour accord, le candidat'), MARGIN + CONTENT / 2, y + 30, {
    width: CONTENT / 2,
  });
  doc.end();
  return done;
}
