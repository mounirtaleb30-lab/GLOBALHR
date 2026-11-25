import { z } from 'zod';
import { payrollLabelsSchema } from './base.js';

/**
 * Éléments fixes de paie (ADR-079) : prime de transport, de panier… — montant mensuel propre
 * à chaque collaborateur (entrée RECURRING des règles) et rubrique qui le paie. Le catalogue
 * les ajoute, modifie ou supprime dans un BROUILLON des règles du pays : la publication à une
 * date d'effet garde intacts les mois déjà calculés (ADR-062/063).
 *
 * Élément SIMPLE : une seule rubrique « montant (au prorata ou non) si montant > 0 », sans
 * base ni taux — entièrement géré par le catalogue. Élément AVANCÉ (ex. pack Maroc : part
 * exonérée jusqu'au plafond et excédent imposable) : traitement défini dans l'éditeur des
 * règles ; le catalogue n'en change que le libellé et l'activation.
 */
export const FIXED_ELEMENT_KINDS = ['EARNING', 'BENEFIT', 'DEDUCTION'] as const;
export type FixedElementKind = (typeof FIXED_ELEMENT_KINDS)[number];

type Labels = { fr: string; en: string; ar: string };

/** Formes minimales du contenu des règles (évite un import circulaire avec index.ts) */
interface InputDef {
  code: string;
  type: string;
  source: string;
  default?: string | boolean | null | undefined;
  label: Labels;
  legalReference?: string | undefined;
}
interface ComponentDef {
  code: string;
  kind: string;
  order: number;
  taxable?: boolean | undefined;
  subjectToSocial?: boolean | undefined;
  active?: boolean | undefined;
  applicability?: string | undefined;
  base?: string | undefined;
  ceiling?: string | undefined;
  scale?: string | undefined;
  scaleInput?: string | undefined;
  rateEmployee?: string | undefined;
  rateEmployer?: string | undefined;
  amount?: string | undefined;
  label: Labels;
  legalReference?: string | undefined;
}
interface Content {
  inputs: InputDef[];
  components: ComponentDef[];
  constants: { code: string }[];
}

export interface FixedElement {
  /** Code de l'entrée RECURRING (celui des montants saisis sur les fiches) */
  code: string;
  label: Labels;
  mode: 'SIMPLE' | 'ADVANCED';
  /** Rubriques qui utilisent le montant */
  components: string[];
  kind: FixedElementKind | null;
  taxable: boolean;
  subjectToSocial: boolean;
  prorata: boolean;
  /** Au moins une rubrique calculée */
  active: boolean;
}

const EXPRESSION_FIELDS = [
  'applicability',
  'base',
  'ceiling',
  'scaleInput',
  'rateEmployee',
  'rateEmployer',
  'amount',
] as const;

const PRORATA = (input: string) => `${input} * EMPLOYED_DAYS / PERIOD_DAYS`;
const squash = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();

/** L'expression cite-t-elle la variable (mot entier) ? */
export const mentions = (expression: string | undefined, name: string) =>
  !!expression && new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(expression);

const cites = (c: ComponentDef, name: string) =>
  EXPRESSION_FIELDS.some((f) => mentions(c[f], name)) || c.scale === name;

/** Variables d'une rubrique (montant, base, part patronale) */
const derived = (code: string) => [code, `${code}_BASE`, `${code}_EMPLOYER`];

function isSimple(c: ComponentDef, input: string) {
  const amount = squash(c.amount);
  return (
    (amount === input || amount === PRORATA(input)) &&
    (!squash(c.applicability) || squash(c.applicability) === `${input} > 0`) &&
    !squash(c.base) &&
    !squash(c.ceiling) &&
    !c.scale &&
    !squash(c.rateEmployee) &&
    !squash(c.rateEmployer) &&
    (FIXED_ELEMENT_KINDS as readonly string[]).includes(c.kind)
  );
}

/** Éléments fixes déclarés par un contenu de règles (ordre des entrées) */
export function fixedElementsOf(content: Content): FixedElement[] {
  return content.inputs
    .filter((i) => i.source === 'RECURRING')
    .map((input) => {
      const linked = content.components.filter((c) => cites(c, input.code));
      const simple = linked.length === 1 && isSimple(linked[0]!, input.code);
      const main = linked[0];
      const earning = main?.kind === 'EARNING' || main?.kind === 'BENEFIT';
      return {
        code: input.code,
        label: input.label,
        mode: simple ? 'SIMPLE' : 'ADVANCED',
        components: linked.map((c) => c.code),
        kind:
          main && (FIXED_ELEMENT_KINDS as readonly string[]).includes(main.kind)
            ? (main.kind as FixedElementKind)
            : null,
        taxable: simple ? earning && main!.taxable === true : linked.some((c) => !!c.taxable),
        subjectToSocial: simple
          ? earning && main!.subjectToSocial === true
          : linked.some((c) => !!c.subjectToSocial),
        prorata: linked.some((c) => EXPRESSION_FIELDS.some((f) => mentions(c[f], 'EMPLOYED_DAYS'))),
        active: linked.some((c) => c.active !== false),
      } satisfies FixedElement;
    });
}

export const fixedElementInputSchema = z.strictObject({
  /** Code de la rubrique (le montant saisi sur les fiches s'appelle CODE_AMOUNT) */
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/, 'Code en MAJUSCULES (A-Z, 0-9, _), 32 au plus'),
  label: payrollLabelsSchema,
  kind: z.enum(FIXED_ELEMENT_KINDS),
  taxable: z.boolean(),
  subjectToSocial: z.boolean(),
  prorata: z.boolean(),
  active: z.boolean(),
});
export type FixedElementInput = z.infer<typeof fixedElementInputSchema>;

export const fixedElementPatchSchema = fixedElementInputSchema.omit({ code: true }).partial();
export type FixedElementPatch = z.infer<typeof fixedElementPatchSchema>;

export const FIXED_ELEMENT_ISSUES = [
  'CODE_TAKEN',
  'UNKNOWN_ELEMENT',
  'ADVANCED_ELEMENT',
  'REFERENCED',
] as const;
export type FixedElementIssue = (typeof FIXED_ELEMENT_ISSUES)[number];

export class FixedElementError extends Error {
  constructor(readonly issue: FixedElementIssue) {
    super(issue);
    this.name = 'FixedElementError';
  }
}

/** Code proposé à partir d'un libellé : « Prime de panier » → PRIME_DE_PANIER */
export function codeFromLabel(label: string, max = 32): string {
  const base = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'X_$1');
  return base.slice(0, max).replace(/_+$/, '');
}

/** Noms déjà déclarés par le contenu (entrées, constantes, rubriques et leurs dérivés) */
export function usedNames(content: Content): Set<string> {
  return new Set([
    ...content.inputs.map((i) => i.code),
    ...content.constants.map((c) => c.code),
    ...content.components.flatMap((c) => derived(c.code)),
  ]);
}

const familyOrder = (content: Content, kind: FixedElementKind) => {
  const family =
    kind === 'DEDUCTION'
      ? content.components.filter((c) => c.kind === 'DEDUCTION')
      : content.components.filter((c) => c.kind === 'EARNING' || c.kind === 'BENEFIT');
  const all = content.components.map((c) => c.order);
  if (family.length) return Math.max(...family.map((c) => c.order)) + 1;
  return (all.length ? Math.max(...all) : 0) + 10;
};

const componentOf = (
  input: string,
  e: Omit<FixedElementInput, 'code'> & { code: string },
  order: number,
): ComponentDef => {
  const earning = e.kind !== 'DEDUCTION';
  return {
    code: e.code,
    kind: e.kind,
    order,
    ...(earning ? { taxable: e.taxable, subjectToSocial: e.subjectToSocial } : {}),
    ...(e.active ? {} : { active: false }),
    applicability: `${input} > 0`,
    amount: e.prorata ? PRORATA(input) : input,
    label: e.label,
  };
};

/** Ajoute un élément SIMPLE : entrée CODE_AMOUNT (RECURRING, 0 par défaut) et sa rubrique */
export function addFixedElement<C extends Content>(content: C, e: FixedElementInput): C {
  const input = `${e.code}_AMOUNT`;
  const used = usedNames(content);
  if ([...derived(e.code), input].some((n) => used.has(n))) {
    throw new FixedElementError('CODE_TAKEN');
  }
  return {
    ...content,
    inputs: [
      ...content.inputs,
      { code: input, type: 'number', source: 'RECURRING', default: '0', label: e.label },
    ],
    components: [...content.components, componentOf(input, e, familyOrder(content, e.kind))],
  };
}

/**
 * Modifie un élément : SIMPLE → libellé, nature, traitement, prorata, activation ; AVANCÉ →
 * libellé (de l'entrée) et activation (de toutes ses rubriques) seulement.
 */
export function updateFixedElement<C extends Content>(
  content: C,
  code: string,
  patch: FixedElementPatch,
): C {
  const element = fixedElementsOf(content).find((e) => e.code === code);
  if (!element) throw new FixedElementError('UNKNOWN_ELEMENT');
  const label = patch.label ?? element.label;
  const inputs = content.inputs.map((i) => (i.code === code ? { ...i, label } : i));
  if (element.mode === 'ADVANCED') {
    const treatment = (['kind', 'taxable', 'subjectToSocial', 'prorata'] as const).some(
      (k) => patch[k] !== undefined && patch[k] !== element[k],
    );
    if (treatment) throw new FixedElementError('ADVANCED_ELEMENT');
    return {
      ...content,
      inputs,
      components: content.components.map((c) => {
        if (!element.components.includes(c.code) || patch.active === undefined) return c;
        const { active: _a, ...rest } = c;
        return patch.active ? rest : { ...rest, active: false };
      }),
    };
  }
  const current = content.components.find((c) => c.code === element.components[0])!;
  const kind = patch.kind ?? element.kind!;
  const next = componentOf(
    code,
    {
      code: current.code,
      label: patch.label ?? current.label,
      kind,
      taxable: patch.taxable ?? element.taxable,
      subjectToSocial: patch.subjectToSocial ?? element.subjectToSocial,
      prorata: patch.prorata ?? element.prorata,
      active: patch.active ?? element.active,
    },
    kind === current.kind ? current.order : familyOrder(content, kind),
  );
  return {
    ...content,
    inputs,
    components: content.components.map((c) =>
      c.code === current.code
        ? { ...next, ...(c.legalReference ? { legalReference: c.legalReference } : {}) }
        : c,
    ),
  };
}

/**
 * Supprime un élément (son entrée et ses rubriques). Refus si une AUTRE rubrique cite l'une
 * d'elles : la retirer d'abord dans l'éditeur des règles (ou désactiver l'élément).
 */
export function removeFixedElement<C extends Content>(content: C, code: string): C {
  const element = fixedElementsOf(content).find((e) => e.code === code);
  if (!element) throw new FixedElementError('UNKNOWN_ELEMENT');
  const removed = new Set(element.components);
  const names = [...element.components.flatMap(derived)];
  const others = content.components.filter((c) => !removed.has(c.code));
  if (others.some((c) => names.some((n) => cites(c, n)))) {
    throw new FixedElementError('REFERENCED');
  }
  return {
    ...content,
    inputs: content.inputs.filter((i) => i.code !== code),
    components: others,
  };
}

// ---------------------------------------------------------------------------
// Saisie en masse des montants (fiches des collaborateurs d'une société)
// ---------------------------------------------------------------------------
const isoDate = z.iso.date();
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Montant positif, 2 décimales au plus')
  .refine((v) => Number(v) > 0, 'Montant positif');

export const fixedAmountsQuerySchema = z.object({
  companyId: z.uuid(),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
  date: isoDate,
});

const value = z.object({ amount: z.string(), validFrom: isoDate, validTo: isoDate.nullable() });

export const fixedAmountRowSchema = z.object({
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  employeeNumber: z.string(),
  displayName: z.string(),
  orgUnit: z.string().nullable(),
  /** Valeur en vigueur à la date */
  current: value.nullable(),
  /** Valeur déjà programmée après la date (à corriger sur la fiche) */
  upcoming: value.nullable(),
  /** Faux pour son propre dossier (séparation des tâches) */
  canEdit: z.boolean(),
});
export type FixedAmountRow = z.infer<typeof fixedAmountRowSchema>;

export const fixedAmountsSchema = z.object({
  code: z.string(),
  label: payrollLabelsSchema,
  currency: z.string(),
  rows: z.array(fixedAmountRowSchema),
});
export type FixedAmounts = z.infer<typeof fixedAmountsSchema>;

export const saveFixedAmountsSchema = z.strictObject({
  companyId: z.uuid(),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
  effectiveDate: isoDate,
  reason: z.string().trim().max(500).optional(),
  /** amount : nouveau montant à la date ; null : arrêt de l'élément à la date */
  changes: z
    .array(z.strictObject({ employmentId: z.uuid(), amount: amount.nullable() }))
    .min(1)
    .max(2000)
    .refine((c) => new Set(c.map((x) => x.employmentId)).size === c.length, {
      message: 'Une seule modification par collaborateur',
    }),
});
export type SaveFixedAmountsInput = z.infer<typeof saveFixedAmountsSchema>;

export const fixedAmountsResultSchema = z.object({
  created: z.int(),
  ended: z.int(),
});

/** Contrats ayant une valeur en cours ou à venir, par code d'élément (pays des règles) */
export const fixedElementUsageSchema = z.record(z.string(), z.int());
