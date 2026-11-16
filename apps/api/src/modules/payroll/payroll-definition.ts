import {
  PAYROLL_HOST_INPUTS,
  type PayrollContent,
  type PayrollIssue,
  payrollContentSchema,
} from '@ghr/contracts';
import {
  type PayrollDefinition,
  type PayrollPack,
  type PreparedPayroll,
  checkDefinition,
  preparePayroll,
} from '@ghr/payroll-engine';

/**
 * Passerelle entre le contenu STOCKÉ d'une version (forme : @ghr/contracts, avec libellés et
 * références) et la définition EXÉCUTABLE du moteur (@ghr/payroll-engine).
 */
export function toDefinition(content: PayrollContent): PayrollDefinition {
  return {
    precision: content.precision,
    inputs: content.inputs.map((i) => ({
      code: i.code,
      type: i.type,
      ...(i.default === undefined ? {} : { default: i.default }),
    })),
    constants: content.constants.map(({ code, value }) => ({ code, value })),
    scales: content.scales.map(({ code, mode, brackets }) => ({ code, mode, brackets })),
    components: content.components.map(
      ({ label: _label, legalReference: _reference, ...rule }) => rule,
    ),
  };
}

const HOST = new Set<string>(PAYROLL_HOST_INPUTS);

/** Anomalies du contenu : celles du moteur + les entrées « dossier » inconnues de la plateforme */
export function contentIssues(content: PayrollContent): PayrollIssue[] {
  const issues: PayrollIssue[] = content.inputs
    .filter((i) => i.source === 'EMPLOYEE' && (!HOST.has(i.code) || i.type !== 'number'))
    .map((i) => ({
      code: 'UNKNOWN_HOST_INPUT',
      path: `inputs.${i.code}`,
      message: `The platform cannot provide ${i.code} from the employee record`,
    }));
  // Élément récurrent : montant de la fiche, 0 pour qui n'en a pas (défaut obligatoire)
  for (const input of content.inputs) {
    if (
      input.source === 'RECURRING' &&
      (input.type !== 'number' || input.default === undefined || input.default === null)
    ) {
      issues.push({
        code: 'INVALID_DEFAULT',
        path: `inputs.${input.code}`,
        message: `A recurring pay item is a number with a default value (usually 0)`,
      });
    }
  }
  return [...issues, ...checkDefinition(toDefinition(content))];
}

/**
 * Socle d'un jeu de règles construit par le client (aucune règle légale) : les données que la
 * plateforme fournit depuis le dossier, et le salaire de base au prorata des jours sous
 * contrat. Cotisations, impôt, primes, barèmes : à ajouter par le client, puis à faire valider.
 */
export function emptyContent(): PayrollContent {
  const label = (fr: string, en: string, ar: string) => ({ fr, en, ar });
  return payrollContentSchema.parse({
    precision: 2,
    legalReference: '',
    inputs: [
      {
        code: 'BASE_SALARY',
        type: 'number',
        source: 'EMPLOYEE',
        label: label('Salaire de base mensuel', 'Monthly base salary', 'الأجر الأساسي الشهري'),
      },
      {
        code: 'SENIORITY_YEARS',
        type: 'number',
        source: 'EMPLOYEE',
        default: '0',
        label: label("Années d'ancienneté", 'Years of seniority', 'سنوات الأقدمية'),
      },
      {
        code: 'DEPENDENTS',
        type: 'number',
        source: 'EMPLOYEE',
        default: '0',
        label: label('Personnes à charge', 'Dependents', 'الأشخاص المتكفل بهم'),
      },
      {
        code: 'CIMR_RATE',
        type: 'number',
        source: 'EMPLOYEE',
        default: '0',
        label: label(
          'Taux salarial de retraite complémentaire',
          'Supplementary pension employee rate',
          'نسبة مساهمة الأجير في التقاعد التكميلي',
        ),
      },
      {
        code: 'PERIOD_DAYS',
        type: 'number',
        source: 'EMPLOYEE',
        default: '30',
        label: label(
          'Jours calendaires du mois',
          'Calendar days in the month',
          'الأيام التقويمية للشهر',
        ),
      },
      {
        code: 'EMPLOYED_DAYS',
        type: 'number',
        source: 'EMPLOYEE',
        default: '30',
        label: label(
          'Jours du mois sous contrat',
          'Days of the month under contract',
          'أيام الشهر تحت العقد',
        ),
      },
      {
        code: 'LEAVE_UNPAID_DAYS',
        type: 'number',
        source: 'EMPLOYEE',
        default: '0',
        label: label(
          'Absences non payées validées (congés)',
          'Validated unpaid absences (leave)',
          'الغيابات غير المؤدى عنها المصادق عليها',
        ),
      },
    ],
    constants: [],
    scales: [],
    components: [
      {
        code: 'SALARY_BASE',
        kind: 'EARNING',
        order: 10,
        taxable: true,
        subjectToSocial: true,
        base: 'BASE_SALARY',
        amount: 'BASE * EMPLOYED_DAYS / PERIOD_DAYS',
        label: label('Salaire de base', 'Base salary', 'الأجر الأساسي'),
      },
    ],
  });
}

/** Contenu d'un pack pays (copié chez le client à l'installation) */
export function packContent(pack: PayrollPack): PayrollContent {
  return payrollContentSchema.parse({
    precision: pack.precision,
    legalReference: pack.legalReference,
    inputs: pack.inputs,
    constants: pack.constants,
    scales: pack.scales,
    components: pack.components,
  });
}

/**
 * Définitions compilées, par version ET révision (`version` optimiste) : une version publiée
 * ne change plus, un brouillon modifié change de clé. Taille bornée (pas de fuite mémoire).
 */
export class PreparedPayrollCache {
  private readonly entries = new Map<string, PreparedPayroll>();
  constructor(private readonly max = 64) {}

  get(versionId: string, revision: number, content: PayrollContent): PreparedPayroll {
    const key = `${versionId}:${revision}`;
    const hit = this.entries.get(key);
    if (hit) {
      // Rafraîchit l'ordre d'insertion (éviction du moins récemment utilisé)
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const prepared = preparePayroll(toDefinition(content));
    this.entries.set(key, prepared);
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return prepared;
  }
}

/** Années révolues entre deux dates ISO (anniversaire au 29 février : 28 février) */
export function completedYears(from: string, to: string): number {
  if (to < from) return 0;
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  let years = ty - fy;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const anniversaryDay = Math.min(fd, lastDay);
  if (tm < fm || (tm === fm && td < anniversaryDay)) years -= 1;
  return Math.max(0, years);
}

/** Premier et dernier jour d'un mois `AAAA-MM` */
export function monthBounds(period: string): { start: string; end: string } {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start: `${period}-01`, end };
}
