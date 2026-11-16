import { useLocale } from 'next-intl';

/** Montants (chaînes décimales exactes du serveur) et taux, formatés selon la langue */
export function usePayrollFormat() {
  const locale = useLocale();
  const money = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 4 });
  return {
    amount: (value: string | null | undefined, currency?: string) =>
      value === null || value === undefined
        ? '—'
        : `${money.format(Number(value))}${currency ? ` ${currency}` : ''}`,
    rate: (value: string | null | undefined) =>
      value === null || value === undefined ? '—' : percent.format(Number(value)),
  };
}

/** Saisie décimale tolérante (virgule ou point, espaces) → chaîne décimale `1234.5` */
export const toDecimal = (value: string) => value.replace(/\s/g, '').replace(',', '.');

/** Seul le libellé français est obligatoire : anglais et arabe le reprennent s'ils sont vides */
export const completeLabels = (l: { fr: string; en: string; ar: string }) => {
  const fr = l.fr.trim();
  return { fr, en: l.en.trim() || fr, ar: l.ar.trim() || fr };
};

/** Mois `AAAA-MM` en cours (UTC) */
export const currentMonth = () => new Date().toISOString().slice(0, 7);
