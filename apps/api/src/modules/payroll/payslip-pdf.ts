import type { PayrollLine, PayslipTemplateSettings } from '@ghr/contracts';
import PDFDocument from 'pdfkit';
import { pdfSafe } from '../../core/pdf/pdf-safe.js';

export { pdfSafe };

/**
 * Rendu PDF d'un bulletin de paie (ADR-064) — fonction PURE : ce qui est affiché dépend
 * uniquement du modèle (réglages guidés) et des données fournies ; aucune règle de paie ici.
 * Polices standard PDF (jeu WinAnsi : français, anglais) ; caractères hors jeu remplacés.
 */
export interface PayslipDocument {
  settings: PayslipTemplateSettings;
  /** Filigrane (PROVISOIRE avant la clôture, EXEMPLE pour un aperçu) */
  watermark?: string;
  employer: {
    legalName: string;
    identifiers: { label: string; value: string }[];
    logo?: Buffer | null;
    accent?: string | null;
  };
  employee: { displayName: string; fields: { label: string; value: string }[] };
  /** `AAAA-MM` */
  period: string;
  currency: string;
  lines: PayrollLine[];
  totals: Record<string, string>;
  cumulatives?: { year: number; totals: Record<string, string> } | null;
  /** Date de référence du document (déterminisme : date de clôture) */
  issuedAt: Date;
  /** Bulletin rectificatif d'un mois clôturé (ADR-075) */
  corrected?: boolean;
}

type Lang = PayslipTemplateSettings['language'];

const TEXT = {
  fr: {
    title: 'BULLETIN DE PAIE',
    correctedTitle: 'BULLETIN RECTIFICATIF',
    period: 'Période',
    employee: 'Salarié',
    component: 'Rubrique',
    base: 'Base',
    rate: 'Taux',
    gain: 'Gains',
    deduction: 'Retenues',
    employerRate: 'Taux pat.',
    employerAmount: 'Part patronale',
    earnings: 'Rémunération',
    contributions: 'Cotisations',
    taxes: 'Impôt',
    deductions: 'Autres retenues',
    information: 'Informations de calcul',
    benefit: 'avantage en nature, non versé',
    gross: 'Salaire brut',
    employeeContributions: 'Cotisations salariales',
    taxesTotal: 'Impôt retenu',
    deductionsTotal: 'Autres retenues',
    netPay: 'NET À PAYER',
    employerContributions: 'Cotisations patronales',
    employerCost: 'Coût employeur',
    cumulatives: 'Cumuls',
    netTaxable: 'Brut imposable',
    page: 'Page',
  },
  en: {
    title: 'PAYSLIP',
    correctedTitle: 'CORRECTED PAYSLIP',
    period: 'Period',
    employee: 'Employee',
    component: 'Component',
    base: 'Base',
    rate: 'Rate',
    gain: 'Earnings',
    deduction: 'Deductions',
    employerRate: 'Empl. rate',
    employerAmount: 'Employer part',
    earnings: 'Pay',
    contributions: 'Contributions',
    taxes: 'Tax',
    deductions: 'Other deductions',
    information: 'Calculation information',
    benefit: 'benefit in kind, not paid',
    gross: 'Gross salary',
    employeeContributions: 'Employee contributions',
    taxesTotal: 'Tax withheld',
    deductionsTotal: 'Other deductions',
    netPay: 'NET PAY',
    employerContributions: 'Employer contributions',
    employerCost: 'Employer cost',
    cumulatives: 'Year to date',
    netTaxable: 'Taxable gross',
    page: 'Page',
  },
} as const satisfies Record<Lang, Record<string, string>>;

const MARGIN = 40;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const CONTENT = PAGE_WIDTH - 2 * MARGIN;
const GREY = '#5b6578';
const LINE = '#d5dae1';

export function renderPayslipPdf(input: PayslipDocument): Promise<Buffer> {
  const { settings } = input;
  const t = TEXT[settings.language];
  const locale = settings.language === 'fr' ? 'fr-FR' : 'en-GB';
  const money = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 4 });
  const amount = (v: string | null | undefined) =>
    v === null || v === undefined ? '' : pdfSafe(money.format(Number(v)));
  const rate = (v: string | null | undefined) =>
    v === null || v === undefined ? '' : pdfSafe(percent.format(Number(v)));
  const accent =
    input.employer.accent && /^#[0-9a-f]{6}$/i.test(input.employer.accent)
      ? input.employer.accent
      : '#3730a3';
  const [year, month] = input.period.split('-').map(Number) as [number, number];
  const periodLabel = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));

  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: {
      Title: pdfSafe(`${t.title} ${input.period} - ${input.employee.displayName}`),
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

  const watermark = () => {
    if (!input.watermark) return;
    doc.save();
    doc.rotate(-35, { origin: [PAGE_WIDTH / 2, PAGE_HEIGHT / 2] });
    doc
      .font('Helvetica-Bold')
      .fontSize(72)
      .fillColor('#e4e7ec')
      .text(pdfSafe(input.watermark), 0, PAGE_HEIGHT / 2 - 40, {
        width: PAGE_WIDTH,
        align: 'center',
      });
    doc.restore();
  };
  watermark();
  doc.on('pageAdded', watermark);

  // ---- En-tête : logo, employeur, titre, période --------------------------------------
  let y = MARGIN;
  if (settings.showLogo && input.employer.logo) {
    try {
      doc.image(input.employer.logo, MARGIN, y, { fit: [130, 50] });
    } catch {
      // Logo illisible : le bulletin reste édité sans lui
    }
  }
  doc.font('Helvetica-Bold').fontSize(16).fillColor(accent);
  doc.text(input.corrected ? t.correctedTitle : t.title, MARGIN, y, {
    width: CONTENT,
    align: 'right',
  });
  doc.font('Helvetica').fontSize(10).fillColor('#0f172a');
  doc.text(pdfSafe(`${t.period} : ${periodLabel}`), MARGIN, y + 22, {
    width: CONTENT,
    align: 'right',
  });
  y += 60;

  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a');
  doc.text(pdfSafe(input.employer.legalName), MARGIN, y, { width: CONTENT / 2 - 10 });
  let left = doc.y + 2;
  doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
  for (const id of input.employer.identifiers) {
    doc.text(pdfSafe(`${id.label} : ${id.value}`), MARGIN, left, { width: CONTENT / 2 - 10 });
    left = doc.y;
  }

  // Bloc salarié (à droite)
  const boxX = MARGIN + CONTENT / 2;
  const boxTop = y;
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a');
  doc.text(pdfSafe(input.employee.displayName), boxX + 8, boxTop + 6, { width: CONTENT / 2 - 16 });
  let right = doc.y + 2;
  doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
  for (const field of input.employee.fields) {
    doc.text(pdfSafe(`${field.label} : ${field.value}`), boxX + 8, right, {
      width: CONTENT / 2 - 16,
    });
    right = doc.y;
  }
  const boxBottom = right + 6;
  doc
    .roundedRect(boxX, boxTop, CONTENT / 2, boxBottom - boxTop, 6)
    .lineWidth(0.8)
    .strokeColor(LINE)
    .stroke();
  y = Math.max(left, boxBottom) + 16;

  // ---- Tableau des rubriques -----------------------------------------------------------
  const employer = settings.showEmployerContributions;
  const columns: { key: string; label: string; width: number; align: 'left' | 'right' }[] = [
    { key: 'label', label: t.component, width: 0, align: 'left' },
    ...(settings.showBases
      ? [
          { key: 'base', label: t.base, width: 62, align: 'right' as const },
          { key: 'rate', label: t.rate, width: 46, align: 'right' as const },
        ]
      : []),
    { key: 'gain', label: t.gain, width: 66, align: 'right' },
    { key: 'deduction', label: t.deduction, width: 66, align: 'right' },
    ...(employer
      ? [
          { key: 'employerRate', label: t.employerRate, width: 46, align: 'right' as const },
          { key: 'employerAmount', label: t.employerAmount, width: 66, align: 'right' as const },
        ]
      : []),
  ];
  const fixed = columns.reduce((sum, c) => sum + c.width, 0);
  (columns[0] as { width: number }).width = CONTENT - fixed;

  const header = () => {
    doc.rect(MARGIN, y, CONTENT, 18).fill('#f1f5f9');
    let x = MARGIN;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a');
    for (const c of columns) {
      doc.text(c.label, x + 4, y + 5, { width: c.width - 8, align: c.align });
      x += c.width;
    }
    y += 20;
  };
  const ensure = (height: number) => {
    if (y + height > PAGE_HEIGHT - 110) {
      doc.addPage();
      y = MARGIN;
      header();
    }
  };
  const row = (cells: Record<string, string>, options: { bold?: boolean; note?: string } = {}) => {
    const labelWidth = (columns[0] as { width: number }).width - 8;
    doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    const height = Math.max(14, doc.heightOfString(cells.label ?? '', { width: labelWidth }) + 4);
    ensure(height + (options.note ? 10 : 0));
    let x = MARGIN;
    doc.fillColor('#0f172a');
    for (const c of columns) {
      doc.text(cells[c.key] ?? '', x + 4, y + 2, { width: c.width - 8, align: c.align });
      x += c.width;
    }
    y += height;
    if (options.note) {
      doc.font('Helvetica-Oblique').fontSize(7).fillColor(GREY);
      doc.text(pdfSafe(options.note), MARGIN + 10, y - 2, { width: labelWidth });
      y += 8;
    }
    doc
      .moveTo(MARGIN, y)
      .lineTo(MARGIN + CONTENT, y)
      .lineWidth(0.4)
      .strokeColor(LINE)
      .stroke();
  };
  const section = (title: string) => {
    ensure(30);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(accent);
    doc.text(pdfSafe(title.toUpperCase()), MARGIN + 4, y + 4, { width: CONTENT });
    y += 16;
  };

  const hidden = new Set(settings.hiddenComponents);
  const visible = (line: PayrollLine) =>
    !hidden.has(line.code) &&
    (settings.showZeroLines ||
      Number(line.employeeAmount) !== 0 ||
      Number(line.employerAmount) !== 0);
  const labelOf = (line: PayrollLine) =>
    pdfSafe(line.label[settings.language] || line.label.fr || line.code);

  header();
  const groups: { title: string; kinds: PayrollLine['kind'][] }[] = [
    { title: t.earnings, kinds: ['EARNING', 'BENEFIT'] },
    { title: t.contributions, kinds: ['CONTRIBUTION'] },
    { title: t.taxes, kinds: ['TAX'] },
    { title: t.deductions, kinds: ['DEDUCTION'] },
  ];
  for (const group of groups) {
    const lines = input.lines.filter((l) => group.kinds.includes(l.kind) && visible(l));
    if (!lines.length) continue;
    section(group.title);
    for (const line of lines) {
      const earning = line.kind === 'EARNING' || line.kind === 'BENEFIT';
      row(
        {
          label: labelOf(line),
          base: amount(line.base),
          rate: rate(line.rateEmployee),
          gain: earning ? amount(line.employeeAmount) : '',
          // Cotisation purement patronale : aucune retenue affichée
          deduction:
            earning || (line.rateEmployee === null && Number(line.employeeAmount) === 0)
              ? ''
              : amount(line.employeeAmount),
          employerRate: line.kind === 'CONTRIBUTION' ? rate(line.rateEmployer) : '',
          employerAmount: line.kind === 'CONTRIBUTION' ? amount(line.employerAmount) : '',
        },
        line.kind === 'BENEFIT' ? { note: t.benefit } : {},
      );
    }
  }

  // ---- Totaux ------------------------------------------------------------------------
  ensure(130);
  y += 10;
  const totals = input.totals;
  const totalRows: [string, string | undefined][] = [
    [t.gross, totals.GROSS],
    [t.employeeContributions, totals.EMPLOYEE_CONTRIBUTIONS],
    [t.taxesTotal, totals.TAXES],
    [t.deductionsTotal, totals.DEDUCTIONS],
  ];
  const boxW = 250;
  const tx = MARGIN + CONTENT - boxW;
  doc.font('Helvetica').fontSize(9).fillColor('#0f172a');
  for (const [label, value] of totalRows) {
    doc.text(label, tx, y, { width: boxW - 100 });
    doc.text(amount(value), tx + boxW - 100, y, { width: 100, align: 'right' });
    y += 14;
  }
  doc.rect(tx, y, boxW, 26).fill(accent);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff');
  doc.text(t.netPay, tx + 8, y + 8, { width: boxW - 120 });
  doc.text(pdfSafe(`${amount(totals.NET_PAY)} ${input.currency}`), tx + boxW - 128, y + 8, {
    width: 120,
    align: 'right',
  });
  y += 34;
  if (employer) {
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
    doc.text(
      pdfSafe(`${t.employerContributions} : ${amount(totals.EMPLOYER_CONTRIBUTIONS)}`),
      tx,
      y,
      {
        width: boxW,
        align: 'right',
      },
    );
    y += 12;
    doc.text(pdfSafe(`${t.employerCost} : ${amount(totals.EMPLOYER_COST)}`), tx, y, {
      width: boxW,
      align: 'right',
    });
    y += 14;
  }

  // ---- Informations de calcul (net imposable…) ----------------------------------------
  if (settings.showInformationLines) {
    const infos = input.lines.filter((l) => l.kind === 'INFO' && visible(l));
    if (infos.length) {
      ensure(20 + infos.length * 12);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(accent);
      doc.text(pdfSafe(t.information.toUpperCase()), MARGIN, y, { width: CONTENT / 2 });
      y += 12;
      doc.font('Helvetica').fontSize(8).fillColor('#0f172a');
      for (const info of infos) {
        doc.text(labelOf(info), MARGIN, y, { width: CONTENT / 2 - 90 });
        doc.text(amount(info.employeeAmount), MARGIN + CONTENT / 2 - 90, y, {
          width: 80,
          align: 'right',
        });
        y += 12;
      }
    }
  }

  // ---- Cumuls annuels -----------------------------------------------------------------
  if (settings.showCumulatives && input.cumulatives) {
    ensure(40);
    y += 6;
    const c = input.cumulatives.totals;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(accent);
    doc.text(pdfSafe(`${t.cumulatives} ${input.cumulatives.year}`.toUpperCase()), MARGIN, y, {
      width: CONTENT,
    });
    y += 12;
    doc.font('Helvetica').fontSize(8).fillColor('#0f172a');
    const items: [string, string | undefined][] = [
      [t.gross, c.GROSS],
      [t.netTaxable, c.GROSS_TAXABLE],
      [t.employeeContributions, c.EMPLOYEE_CONTRIBUTIONS],
      [t.taxesTotal, c.TAXES],
      [t.netPay, c.NET_PAY],
    ];
    const w = CONTENT / items.length;
    items.forEach(([label, value], i) => {
      doc.text(pdfSafe(label), MARGIN + i * w, y, { width: w - 6 });
      doc.font('Helvetica-Bold').text(amount(value), MARGIN + i * w, y + 11, { width: w - 6 });
      doc.font('Helvetica');
    });
    y += 28;
  }

  // ---- Mentions légales, pied de page ------------------------------------------------
  const mentions = [settings.legalMentions, settings.footer].filter((s) => s.trim());
  if (mentions.length) {
    ensure(50);
    y += 8;
    doc.font('Helvetica').fontSize(7.5).fillColor(GREY);
    for (const text of mentions) {
      doc.text(pdfSafe(text), MARGIN, y, { width: CONTENT });
      y = doc.y + 4;
    }
  }

  doc.end();
  return done;
}
