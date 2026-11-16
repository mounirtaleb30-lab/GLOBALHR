import { z } from 'zod';

/** Éléments partagés des contrats de paie (évite les imports circulaires entre fichiers) */
export const PAYROLL_AGGREGATES = [
  'GROSS',
  'GROSS_TAXABLE',
  'GROSS_SOCIAL',
  'EMPLOYEE_CONTRIBUTIONS',
  'EMPLOYER_CONTRIBUTIONS',
  'TAXES',
  'DEDUCTIONS',
  'NET_PAY',
  'EMPLOYER_COST',
] as const;
export type PayrollAggregate = (typeof PAYROLL_AGGREGATES)[number];

export const payrollLabelsSchema = z.object({
  fr: z.string().trim().min(1).max(200),
  en: z.string().trim().min(1).max(200),
  ar: z.string().trim().min(1).max(200),
});
