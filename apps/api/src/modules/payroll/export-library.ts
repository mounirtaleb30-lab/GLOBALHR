import type {
  ExportField,
  PayrollExportDefinition,
  PayrollExportLibraryItem,
} from '@ghr/contracts';

/**
 * Bibliothèque de modèles d'export PRÉ-REMPLIS (ADR-065) : points de départ À VÉRIFIER par le
 * client (banque, cabinet comptable, organisme social) avant tout usage réel. Installés, ils
 * deviennent des modèles du client, librement modifiables.
 */
export interface LibraryTemplate extends PayrollExportLibraryItem {
  definition: PayrollExportDefinition;
}

const text = (label: string, value: string, extra: Partial<ExportField> = {}): ExportField => ({
  label,
  value,
  type: 'TEXT',
  ...extra,
});
const amount = (label: string, value: string, extra: Partial<ExportField> = {}): ExportField => ({
  label,
  value,
  type: 'AMOUNT',
  decimals: 2,
  ...extra,
});
const fixedText = (label: string, value: string, width: number, extra: Partial<ExportField> = {}) =>
  text(label, value, { width, ascii: true, uppercase: true, ...extra });
const fixedNumber = (
  label: string,
  value: string,
  width: number,
  extra: Partial<ExportField> = {},
) => ({ label, value, type: 'INTEGER', width, pad: '0', align: 'RIGHT', ...extra }) as ExportField;
const fixedAmount = (label: string, value: string, width: number) =>
  amount(label, value, { width, impliedDecimals: true, pad: '0', align: 'RIGHT' });
const filler = (width: number) => text('Zone réservée', '""', { width });

/** Virement générique : une ligne par salarié payé (net > 0) */
const GENERIC_TRANSFER: LibraryTemplate = {
  code: 'GENERIC_TRANSFER_CSV',
  version: '1',
  labels: {
    fr: 'Virements de salaires — CSV générique',
    en: 'Salary transfers — generic CSV',
    ar: 'تحويلات الأجور — CSV عام',
  },
  description: {
    fr: 'Une ligne par collaborateur payé : bénéficiaire, compte, BIC, net à payer, devise, libellé.',
    en: 'One line per paid employee: beneficiary, account, BIC, net pay, currency, reference.',
    ar: 'سطر لكل متعاون مؤدى له: المستفيد، الحساب، BIC، الصافي، العملة، البيان.',
  },
  kind: 'BANK_TRANSFER',
  format: 'CSV',
  countryCode: null,
  toVerify: {
    fr: 'Colonnes, séparateur et encodage attendus par votre banque pour un virement de masse.',
    en: 'Columns, separator and encoding expected by your bank for bulk transfers.',
    ar: 'الأعمدة والفاصل والترميز التي يطلبها بنككم للتحويل الجماعي.',
  },
  definition: {
    format: 'CSV',
    rows: 'EMPLOYEES',
    encoding: 'UTF8_BOM',
    lineEnding: 'CRLF',
    fileName: 'concat("virements-", COMPANY_CODE, "-", PERIOD, ".csv")',
    csv: { separator: ';', quoteAll: false, headerRow: true },
    filter: 'NET_PAY > 0',
    headers: [],
    rowRecords: [
      {
        name: 'Virement',
        fields: [
          text('Matricule', 'EMPLOYEE_NUMBER'),
          text('Bénéficiaire', 'ACCOUNT_HOLDER', { required: true }),
          text('Compte', 'coalesce(IBAN, BANK_ACCOUNT)', { required: true }),
          text('BIC', 'coalesce(BIC, "")'),
          amount('Montant', 'NET_PAY', { decimalSeparator: ',' }),
          text('Devise', 'CURRENCY'),
          text('Libellé', 'concat("Salaire ", PERIOD)'),
        ],
      },
    ],
    footers: [],
    parameters: [],
  },
};

const SEPA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>{{ replace(EXPORT_ID, "-", "") }}</MsgId>
      <CreDtTm>{{ substr(CREATED_AT, 1, 19) }}</CreDtTm>
      <NbOfTxs>{{ ROW_COUNT }}</NbOfTxs>
      <CtrlSum>{{ TOTAL_NET_PAY }}</CtrlSum>
      <InitgPty><Nm>{{ substr(COMPANY_NAME, 1, 70) }}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>{{ concat("SAL-", COMPANY_CODE, "-", PERIOD) }}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>{{ ROW_COUNT }}</NbOfTxs>
      <CtrlSum>{{ TOTAL_NET_PAY }}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><CtgyPurp><Cd>SALA</Cd></CtgyPurp></PmtTpInf>
      <ReqdExctnDt>{{ PAYMENT_DATE }}</ReqdExctnDt>
      <Dbtr><Nm>{{ substr(COMPANY_NAME, 1, 70) }}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>{{ DEBTOR_IBAN }}</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><BIC>{{ DEBTOR_BIC }}</BIC></FinInstnId></DbtrAgt>
      <ChrgBr>SLEV</ChrgBr>
{{#rows}}      <CdtTrfTxInf>
        <PmtId><EndToEndId>{{ concat("SAL-", PERIOD, "-", EMPLOYEE_NUMBER) }}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="{{ CURRENCY }}">{{ NET_PAY }}</InstdAmt></Amt>
        <Cdtr><Nm>{{ substr(ACCOUNT_HOLDER, 1, 70) }}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>{{ IBAN }}</IBAN></Id></CdtrAcct>
        <Purp><Cd>SALA</Cd></Purp>
        <RmtInf><Ustrd>{{ concat("Salaire ", PERIOD) }}</Ustrd></RmtInf>
      </CdtTrfTxInf>
{{/rows}}    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`;

/** Virement SEPA (ISO 20022 pain.001.001.03), salaires en euros, IBAN seul côté bénéficiaire */
const SEPA_TRANSFER: LibraryTemplate = {
  code: 'SEPA_PAIN_001',
  version: '1',
  labels: {
    fr: 'Virements SEPA — pain.001.001.03 (XML)',
    en: 'SEPA credit transfers — pain.001.001.03 (XML)',
    ar: 'تحويلات SEPA — pain.001.001.03 (XML)',
  },
  description: {
    fr: 'Ordre de virement ISO 20022 : un lot, une transaction par collaborateur payé (code SALA).',
    en: 'ISO 20022 transfer order: one batch, one transaction per paid employee (SALA code).',
    ar: 'أمر تحويل ISO 20022: دفعة واحدة، معاملة لكل متعاون مؤدى له (الرمز SALA).',
  },
  kind: 'BANK_TRANSFER',
  format: 'XML',
  countryCode: null,
  toVerify: {
    fr: 'Zone SEPA et euros uniquement. Version du schéma (pain.001.001.03 ou .09) et options attendues par votre banque ; IBAN et BIC du compte émetteur à saisir dans les paramètres.',
    en: 'SEPA area and euros only. Schema version (pain.001.001.03 or .09) and options expected by your bank; enter the debtor IBAN and BIC in the parameters.',
    ar: 'منطقة SEPA وباليورو فقط. نسخة المخطط والخيارات التي يطلبها بنككم؛ أدخلوا IBAN وBIC حساب المصدر في المعايير.',
  },
  definition: {
    format: 'XML',
    rows: 'EMPLOYEES',
    encoding: 'UTF8',
    lineEnding: 'LF',
    fileName: 'concat("sepa-", COMPANY_CODE, "-", PERIOD, ".xml")',
    filter: 'NET_PAY > 0',
    headers: [],
    rowRecords: [],
    footers: [],
    xml: SEPA_XML,
    parameters: [
      { code: 'DEBTOR_IBAN', label: 'IBAN du compte émetteur', value: '' },
      { code: 'DEBTOR_BIC', label: 'BIC de la banque émettrice', value: '' },
    ],
  },
};

const B00_FILLER = 260 - 3 - 7 - 6;
/** Bordereau de déclaration des salaires (e-BDS) — STRUCTURE INDICATIVE, À VÉRIFIER */
const CNSS_MA: LibraryTemplate = {
  code: 'CNSS_MA_BDS',
  version: '1',
  labels: {
    fr: 'CNSS Maroc — bordereau de déclaration des salaires (indicatif)',
    en: 'CNSS Morocco — salary declaration (indicative)',
    ar: 'الضمان الاجتماعي (المغرب) — جدول التصريح بالأجور (إرشادي)',
  },
  description: {
    fr: 'Fichier à largeur fixe (260 caractères par enregistrement) : en-tête, employeur, une ligne par salarié (immatriculation, jours, salaire réel et plafonné), totaux.',
    en: 'Fixed-width file (260 characters per record): header, employer, one line per employee (registration, days, actual and capped salary), totals.',
    ar: 'ملف بعرض ثابت (260 حرفاً لكل تسجيل): رأس، المشغل، سطر لكل أجير، المجاميع.',
  },
  kind: 'DECLARATION',
  format: 'FIXED',
  countryCode: 'MA',
  toVerify: {
    fr: 'STRUCTURE INDICATIVE : types d’enregistrement, positions, largeurs et codes à vérifier contre le cahier des charges e-BDS de la CNSS (version en vigueur) avant tout dépôt sur Damancom, qui part en principe du fichier préétabli fourni par la CNSS. Jours déclarés plafonnés à 26, salaire plafonné à 6 000 MAD : à confirmer.',
    en: 'INDICATIVE STRUCTURE: record types, positions, widths and codes must be checked against the CNSS e-BDS specification (current version) before any filing on Damancom, which normally starts from the pre-filled file supplied by the CNSS. Days capped at 26, salary capped at MAD 6,000: to be confirmed.',
    ar: 'بنية إرشادية: يجب التحقق من أنواع التسجيلات والمواقع والعروض والرموز وفق دفتر تحملات e-BDS للصندوق قبل أي إيداع على Damancom.',
  },
  definition: {
    format: 'FIXED',
    rows: 'EMPLOYEES',
    encoding: 'LATIN1',
    lineEnding: 'CRLF',
    fileName: 'concat("DS_", COMPANY_SOCIAL_SECURITY, "_", replace(PERIOD, "-", ""), ".txt")',
    filter: 'GROSS_SOCIAL > 0',
    headers: [
      {
        name: 'B00',
        fields: [
          fixedText('Type', '"B00"', 3),
          fixedNumber('N° affiliation', 'COMPANY_SOCIAL_SECURITY', 7, {
            type: 'TEXT',
            required: true,
          }),
          text('Période', 'PERIOD_START', { type: 'DATE', dateFormat: 'YYYYMM', width: 6 }),
          filler(B00_FILLER),
        ],
      },
      {
        name: 'B01',
        fields: [
          fixedText('Type', '"B01"', 3),
          fixedNumber('N° affiliation', 'COMPANY_SOCIAL_SECURITY', 7, {
            type: 'TEXT',
            required: true,
          }),
          text('Période', 'PERIOD_START', { type: 'DATE', dateFormat: 'YYYYMM', width: 6 }),
          fixedText('Raison sociale', 'COMPANY_NAME', 40),
          fixedNumber('Nombre de salariés', 'ROW_COUNT', 6),
          fixedAmount('Masse salariale', 'TOTAL_GROSS_SOCIAL', 13),
          filler(260 - 3 - 7 - 6 - 40 - 6 - 13),
        ],
      },
    ],
    rowRecords: [
      {
        name: 'B02',
        fields: [
          fixedText('Type', '"B02"', 3),
          fixedNumber('N° affiliation', 'COMPANY_SOCIAL_SECURITY', 7, { type: 'TEXT' }),
          text('Période', 'PERIOD_START', { type: 'DATE', dateFormat: 'YYYYMM', width: 6 }),
          fixedNumber('N° immatriculation', 'SOCIAL_SECURITY_NUMBER', 9, {
            type: 'TEXT',
            required: true,
          }),
          fixedText('Nom et prénom', 'concat(LAST_NAME, " ", FIRST_NAME)', 60),
          fixedNumber('Enfants', 'coalesce(IN_DEPENDENTS, 0)', 2),
          fixedNumber(
            'Jours déclarés',
            'round(min(26, IN_EMPLOYED_DAYS * 26 / IN_PERIOD_DAYS), 0)',
            2,
          ),
          fixedAmount('Salaire réel', 'GROSS_SOCIAL', 13),
          fixedAmount('Salaire plafonné', 'min(GROSS_SOCIAL, 6000)', 13),
          filler(260 - 3 - 7 - 6 - 9 - 60 - 2 - 2 - 13 - 13),
        ],
      },
    ],
    footers: [
      {
        name: 'B03',
        fields: [
          fixedText('Type', '"B03"', 3),
          fixedNumber('N° affiliation', 'COMPANY_SOCIAL_SECURITY', 7, { type: 'TEXT' }),
          text('Période', 'PERIOD_START', { type: 'DATE', dateFormat: 'YYYYMM', width: 6 }),
          fixedNumber('Nombre de salariés', 'ROW_COUNT', 6),
          fixedAmount('Total salaires réels', 'TOTAL_GROSS_SOCIAL', 15),
          filler(260 - 3 - 7 - 6 - 6 - 15),
        ],
      },
    ],
    parameters: [],
  },
};

/** Journal de paie (plan comptable marocain) : écritures cumulées par compte */
const ACCOUNTING_MA: LibraryTemplate = {
  code: 'ACCOUNTING_MA_JOURNAL',
  version: '1',
  labels: {
    fr: 'Journal de paie — plan comptable marocain (CSV)',
    en: 'Payroll journal — Moroccan chart of accounts (CSV)',
    ar: 'يومية الأجور — المخطط المحاسبي المغربي (CSV)',
  },
  description: {
    fr: 'Écritures de paie cumulées par compte : rémunérations (6171), charges sociales (6174), net dû (4432), organismes sociaux (4441, 4443), impôt (4452), avances (3431).',
    en: 'Payroll entries summed by account: salaries (6171), social charges (6174), net due (4432), social bodies (4441, 4443), tax (4452), advances (3431).',
    ar: 'قيود الأجور مجمعة حسب الحساب.',
  },
  kind: 'ACCOUNTING',
  format: 'CSV',
  countryCode: 'MA',
  toVerify: {
    fr: 'Comptes, libellés et colonnes à faire valider par votre comptable ; toute rubrique ajoutée à vos règles doit être imputée (sinon : écritures déséquilibrées, signalées).',
    en: 'Accounts, labels and columns to be validated by your accountant; any component added to your rules must be mapped (otherwise: unbalanced entries, reported).',
    ar: 'يجب أن يصادق محاسبكم على الحسابات والأعمدة.',
  },
  definition: {
    format: 'CSV',
    rows: 'ACCOUNTING_ENTRIES',
    encoding: 'UTF8_BOM',
    lineEnding: 'CRLF',
    fileName: 'concat("journal-paie-", COMPANY_CODE, "-", PERIOD, ".csv")',
    csv: { separator: ';', quoteAll: false, headerRow: true },
    headers: [],
    rowRecords: [
      {
        name: 'Écriture',
        fields: [
          text('Journal', '"PAIE"'),
          text('Date', 'PERIOD_END', { type: 'DATE', dateFormat: 'DD/MM/YYYY' }),
          text('Compte', 'ACCOUNT'),
          text('Libellé', 'concat(LABEL, " ", PERIOD)'),
          amount('Débit', 'DEBIT', { decimalSeparator: ',' }),
          amount('Crédit', 'CREDIT', { decimalSeparator: ',' }),
        ],
      },
    ],
    footers: [],
    accounting: {
      groupBy: 'ACCOUNT',
      lines: [
        {
          source: 'GROSS',
          amount: 'EMPLOYEE',
          side: 'DEBIT',
          account: '6171',
          label: 'Rémunérations du personnel',
        },
        {
          source: 'NET_PAY',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '4432',
          label: 'Rémunérations dues au personnel',
        },
        {
          source: 'CNSS',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '4441',
          label: 'CNSS part salariale',
        },
        {
          source: 'AMO',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '4441',
          label: 'AMO part salariale',
        },
        {
          source: 'CIMR',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '4443',
          label: 'CIMR part salariale',
        },
        {
          source: 'INCOME_TAX',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '4452',
          label: 'Impôt sur le revenu retenu',
        },
        {
          source: 'ADVANCE',
          amount: 'EMPLOYEE',
          side: 'CREDIT',
          account: '3431',
          label: 'Avances au personnel',
        },
        {
          source: 'EMPLOYER_CONTRIBUTIONS',
          amount: 'EMPLOYEE',
          side: 'DEBIT',
          account: '6174',
          label: 'Charges sociales patronales',
        },
        {
          source: 'CNSS',
          amount: 'EMPLOYER',
          side: 'CREDIT',
          account: '4441',
          label: 'CNSS part patronale',
        },
        {
          source: 'AMO',
          amount: 'EMPLOYER',
          side: 'CREDIT',
          account: '4441',
          label: 'AMO part patronale',
        },
        {
          source: 'FAMILY_ALLOWANCES',
          amount: 'EMPLOYER',
          side: 'CREDIT',
          account: '4441',
          label: 'Allocations familiales',
        },
        {
          source: 'VOCATIONAL_TRAINING',
          amount: 'EMPLOYER',
          side: 'CREDIT',
          account: '4441',
          label: 'Taxe de formation professionnelle',
        },
        {
          source: 'CIMR',
          amount: 'EMPLOYER',
          side: 'CREDIT',
          account: '4443',
          label: 'CIMR part patronale',
        },
      ],
    },
    parameters: [],
  },
};

/** État mensuel des retenues d'IR (ADR-076) — à adapter au besoin de votre déclarant */
const IR_MONTHLY_MA: LibraryTemplate = {
  code: 'IR_MA_MONTHLY_STATEMENT',
  version: '1',
  labels: {
    fr: 'IR Maroc — état mensuel des retenues (CSV)',
    en: 'Morocco income tax — monthly withholding statement (CSV)',
    ar: 'الضريبة على الدخل بالمغرب — بيان الاقتطاعات الشهري (CSV)',
  },
  description: {
    fr: 'Une ligne par salarié : matricule, nom, CIN, brut imposable, net imposable, IR retenu.',
    en: 'One line per employee: number, name, national ID, gross taxable, net taxable, tax withheld.',
    ar: 'سطر لكل أجير: الرقم، الاسم، البطاقة الوطنية، الإجمالي الخاضع، الصافي الخاضع، الضريبة المقتطعة.',
  },
  kind: 'DECLARATION',
  format: 'CSV',
  countryCode: 'MA',
  toVerify: {
    fr: 'Document de travail : le versement de l’IR se fait sur SIMPL-IR. Rubriques NET_TAXABLE et INCOME_TAX du pack Maroc.',
    en: 'Working document: income tax is paid on SIMPL-IR. NET_TAXABLE and INCOME_TAX components of the Morocco pack.',
    ar: 'وثيقة عمل: يتم أداء الضريبة عبر SIMPL-IR. بنود NET_TAXABLE وINCOME_TAX من حزمة المغرب.',
  },
  definition: {
    format: 'CSV',
    rows: 'EMPLOYEES',
    encoding: 'UTF8_BOM',
    lineEnding: 'CRLF',
    fileName: 'concat("ir-", COMPANY_CODE, "-", PERIOD, ".csv")',
    csv: { separator: ';', quoteAll: false, headerRow: true },
    headers: [],
    rowRecords: [
      {
        name: 'Salarié',
        fields: [
          text('Matricule', 'EMPLOYEE_NUMBER'),
          text('Nom et prénom', 'FULL_NAME'),
          text('CIN', 'coalesce(NATIONAL_ID, "")'),
          amount('Brut imposable', 'GROSS_TAXABLE', { decimalSeparator: ',' }),
          amount('Net imposable', 'C_NET_TAXABLE', { decimalSeparator: ',' }),
          amount('IR retenu', 'C_INCOME_TAX', { decimalSeparator: ',' }),
        ],
      },
    ],
    footers: [],
    parameters: [],
  },
};

const IR_9421_XML = `<?xml version="1.0" encoding="UTF-8"?>
<TraitementEtSalaire>
  <identifiantFiscal>{{ COMPANY_TAX_ID }}</identifiantFiscal>
  <annee>{{ PERIOD }}</annee>
  <nbrPersoPermanent>{{ ROW_COUNT }}</nbrPersoPermanent>
  <totalMtRevenuBrutImposablePP>{{ TOTAL_GROSS_TAXABLE }}</totalMtRevenuBrutImposablePP>
  <totalIrPrelevePP>{{ TOTAL_TAXES }}</totalIrPrelevePP>
  <listPersonnelPermanent>
{{#rows}}    <PersonnelPermanent>
      <nom>{{ LAST_NAME }}</nom>
      <prenom>{{ FIRST_NAME }}</prenom>
      <numCNI>{{ coalesce(NATIONAL_ID, "") }}</numCNI>
      <numCNSS>{{ coalesce(SOCIAL_SECURITY_NUMBER, "") }}</numCNSS>
      <dateEntree>{{ HIRE_DATE }}</dateEntree>
      <mtBrutTraitementSalaire>{{ GROSS }}</mtBrutTraitementSalaire>
      <mtRevenuBrutImposable>{{ GROSS_TAXABLE }}</mtRevenuBrutImposable>
      <mtFraisProfess>{{ C_PROFESSIONAL_EXPENSES }}</mtFraisProfess>
      <mtCotisationAssur>{{ C_CNSS + C_AMO + C_CIMR }}</mtCotisationAssur>
      <mtRevenuNetImposable>{{ C_NET_TAXABLE }}</mtRevenuNetImposable>
      <irPreleve>{{ TAXES }}</irPreleve>
    </PersonnelPermanent>
{{/rows}}  </listPersonnelPermanent>
</TraitementEtSalaire>
`;

/** État annuel des traitements et salaires 9421 (SIMPL-IR) — STRUCTURE INDICATIVE, À VÉRIFIER */
const IR_9421_MA: LibraryTemplate = {
  code: 'IR_MA_9421',
  version: '1',
  labels: {
    fr: 'IR Maroc — état 9421 des traitements et salaires (XML, indicatif)',
    en: 'Morocco income tax — 9421 salary statement (XML, indicative)',
    ar: 'الضريبة على الدخل بالمغرب — بيان الأجور 9421 (XML، إرشادي)',
  },
  description: {
    fr: 'Déclaration annuelle à partir des cumuls de l’année : une entrée par salarié (identité, brut, net imposable, IR retenu).',
    en: 'Annual declaration from the year totals: one entry per employee (identity, gross, net taxable, tax withheld).',
    ar: 'تصريح سنوي انطلاقًا من مجاميع السنة: مدخل لكل أجير (الهوية، الإجمالي، الصافي الخاضع، الضريبة المقتطعة).',
  },
  kind: 'DECLARATION',
  format: 'XML',
  countryCode: 'MA',
  toVerify: {
    fr: 'STRUCTURE INDICATIVE : noms et ordre des balises, rubriques et totaux à comparer au schéma XSD officiel de la DGI (SIMPL-IR, version en vigueur) avant tout dépôt ; personnel occasionnel, stagiaires et rémunérations exonérées non couverts.',
    en: 'INDICATIVE STRUCTURE: tag names and order, components and totals must be checked against the official DGI XSD (SIMPL-IR, current version) before filing; casual staff, trainees and exempt pay are not covered.',
    ar: 'بنية إرشادية: يجب مقارنة أسماء الوسوم وترتيبها والبنود والمجاميع بمخطط XSD الرسمي للمديرية العامة للضرائب قبل أي إيداع.',
  },
  definition: {
    format: 'XML',
    rows: 'EMPLOYEES',
    encoding: 'UTF8',
    lineEnding: 'LF',
    fileName: 'concat("9421-", COMPANY_CODE, "-", PERIOD, ".xml")',
    headers: [],
    rowRecords: [],
    footers: [],
    xml: IR_9421_XML,
    parameters: [],
  },
};

export const EXPORT_LIBRARY: readonly LibraryTemplate[] = [
  GENERIC_TRANSFER,
  SEPA_TRANSFER,
  CNSS_MA,
  ACCOUNTING_MA,
  IR_MONTHLY_MA,
  IR_9421_MA,
];
