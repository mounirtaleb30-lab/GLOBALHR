import { type AttestationSettings, renderNotificationTemplate } from '@ghr/contracts';
import PDFDocument from 'pdfkit';
import { pdfSafe } from '../../core/pdf/pdf-safe.js';

/**
 * Attestation de formation (ADR-067) — fonction PURE : texte du client (variables
 * contrôlées), logo et couleur, signataire. Polices standard (jeu WinAnsi : français,
 * anglais) ; les caractères hors jeu sont remplacés.
 */
export interface AttestationDocument {
  settings: AttestationSettings;
  companyName: string;
  identifiers: { label: string; value: string }[];
  logo?: Buffer | null;
  accent?: string | null;
  employeeName: string;
  courseTitle: string;
  providerName: string | null;
  startDate: string;
  endDate: string;
  hours: number;
  /** Date d'émission (déterminisme : date de clôture de la session) */
  issuedAt: Date;
  /** Filigrane (aperçu) */
  watermark?: string;
}

const MARGIN = 60;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const CONTENT = PAGE_WIDTH - 2 * MARGIN;

const frDate = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso.slice(0, 10)}T00:00:00Z`),
  );

export function renderAttestationPdf(input: AttestationDocument): Promise<Buffer> {
  const accent = input.accent && /^#[0-9a-f]{6}$/i.test(input.accent) ? input.accent : '#3730a3';
  const hours = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(input.hours);
  const body = renderNotificationTemplate(input.settings.body, {
    employeeName: input.employeeName,
    courseTitle: input.courseTitle,
    startDate: frDate(input.startDate),
    endDate: frDate(input.endDate),
    hours,
    providerName: input.providerName ?? undefined,
    companyName: input.companyName,
  });

  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: {
      Title: pdfSafe(`${input.settings.title} - ${input.employeeName}`),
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

  if (input.watermark) {
    doc.save();
    doc.rotate(-35, { origin: [PAGE_WIDTH / 2, PAGE_HEIGHT / 2] });
    doc
      .font('Helvetica-Bold')
      .fontSize(80)
      .fillColor('#e5e7eb')
      .text(pdfSafe(input.watermark), 0, PAGE_HEIGHT / 2 - 40, {
        width: PAGE_WIDTH,
        align: 'center',
      });
    doc.restore();
  }

  let y = MARGIN;
  if (input.logo) {
    try {
      doc.image(input.logo, MARGIN, y, { fit: [140, 60] });
    } catch {
      // logo illisible : document sans logo
    }
  }
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#111827');
  doc.text(pdfSafe(input.companyName), MARGIN + CONTENT / 2, y, {
    width: CONTENT / 2,
    align: 'right',
  });
  doc.font('Helvetica').fontSize(9).fillColor('#5b6578');
  for (const id of input.identifiers) {
    doc.text(pdfSafe(`${id.label} : ${id.value}`), MARGIN + CONTENT / 2, doc.y + 2, {
      width: CONTENT / 2,
      align: 'right',
    });
  }

  y = 210;
  doc.rect(MARGIN, y, CONTENT, 3).fill(accent);
  doc
    .font('Helvetica-Bold')
    .fontSize(22)
    .fillColor('#111827')
    .text(pdfSafe(input.settings.title.toUpperCase()), MARGIN, y + 30, {
      width: CONTENT,
      align: 'center',
    });

  doc.font('Helvetica').fontSize(12).fillColor('#111827');
  doc.text(pdfSafe(body), MARGIN, y + 100, { width: CONTENT, align: 'justify', lineGap: 6 });

  y = Math.max(doc.y + 60, 560);
  const place = input.settings.city ? `${input.settings.city}, ` : '';
  doc
    .fontSize(11)
    .text(pdfSafe(`${place}le ${frDate(input.issuedAt.toISOString())}`), MARGIN + CONTENT / 2, y, {
      width: CONTENT / 2,
    });
  if (input.settings.signatoryName) {
    doc
      .font('Helvetica-Bold')
      .text(pdfSafe(input.settings.signatoryName), MARGIN + CONTENT / 2, doc.y + 30, {
        width: CONTENT / 2,
      });
  }
  if (input.settings.signatoryTitle) {
    doc
      .font('Helvetica')
      .fillColor('#5b6578')
      .text(pdfSafe(input.settings.signatoryTitle), MARGIN + CONTENT / 2, doc.y + 2, {
        width: CONTENT / 2,
      });
  }
  doc.end();
  return done;
}
