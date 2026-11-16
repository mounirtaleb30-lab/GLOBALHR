'use client';

import { type PayrollRuleSet, payrollRulesFileSchema } from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi } from './api';
import { completeLabels } from './format';

type Start = 'EMPTY' | 'COPY' | 'IMPORT';
type Labels = { fr: string; en: string; ar: string };

/**
 * Jeu de règles d'un pays construit par le client, sans pack : socle vide (données du dossier
 * et salaire de base), copie d'une version existante, ou fichier exporté. Le brouillon créé se
 * complète dans l'éditeur, se publie, puis se fait valider par l'expert paie.
 */
export function CreateRuleSetDialog({
  sets,
  onClose,
  onCreated,
}: {
  sets: readonly PayrollRuleSet[];
  onClose: () => void;
  onCreated: (versionId: string) => Promise<void>;
}) {
  const t = useTranslations('payroll.createSet');
  const tc = useTranslations('common');
  const tp = useTranslations('payroll');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const countries = useQuery({
    queryKey: tenantKeys.countries,
    queryFn: iamApi.countries,
  });
  const installed = new Set(sets.map((s) => s.countryCode));
  const [country, setCountry] = useState('');
  const [currency, setCurrency] = useState('');
  const [labels, setLabels] = useState<Labels>({ fr: '', en: '', ar: '' });
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [start, setStart] = useState<Start>('EMPTY');
  const versions = sets.flatMap((s) =>
    s.versions.map((v) => ({ ...v, country: s.countryCode, labels: s.labels })),
  );
  const [copyOf, setCopyOf] = useState(versions[0]?.id ?? '');
  const [file, setFile] = useState<ReturnType<typeof payrollRulesFileSchema.parse> | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const readFile = async (selected: File | undefined) => {
    setFile(null);
    setFileError(null);
    if (!selected) return;
    try {
      const parsed = payrollRulesFileSchema.safeParse(JSON.parse(await selected.text()));
      if (!parsed.success) throw new Error('format');
      setFile(parsed.data);
      // Pré-remplissage depuis le fichier (modifiable : un autre pays peut reprendre le contenu)
      if (!country && !installed.has(parsed.data.countryCode)) setCountry(parsed.data.countryCode);
      if (!currency) setCurrency(parsed.data.currency);
      if (!labels.fr) setLabels(parsed.data.labels);
    } catch {
      setFileError(t('fileInvalid'));
    }
  };

  const valid =
    /^[A-Z]{2}$/.test(country) &&
    !installed.has(country) &&
    (currency === '' || /^[A-Z]{3}$/.test(currency)) &&
    !!labels.fr.trim() &&
    !!month &&
    (start === 'EMPTY' || (start === 'COPY' && !!copyOf) || (start === 'IMPORT' && !!file));

  const create = useMutation({
    mutationFn: () =>
      payrollApi.createRuleSet({
        countryCode: country,
        ...(currency ? { currency } : {}),
        labels: completeLabels(labels),
        effectiveFrom: `${month}-01`,
        start:
          start === 'EMPTY'
            ? { type: 'EMPTY' }
            : start === 'COPY'
              ? { type: 'COPY', versionId: copyOf }
              : { type: 'IMPORT', content: file!.content },
      }),
    onSuccess: async (v) => {
      toast.success(t('created'));
      await onCreated(v.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('title')}
        description={t('intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('start')}</legend>
            {(['EMPTY', 'COPY', 'IMPORT'] as const).map((s) => (
              <label key={s} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="rule-set-start"
                  className="mt-1"
                  checked={start === s}
                  disabled={s === 'COPY' && versions.length === 0}
                  onChange={() => setStart(s)}
                />
                <span>
                  <strong>{t(`starts.${s}`)}</strong>
                  <span className="block text-xs text-muted-foreground">
                    {t(`startHints.${s}`)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {start === 'COPY' && (
            <Field id="rule-set-copy" label={t('copyOf')}>
              <Select id="rule-set-copy" value={copyOf} onChange={(e) => setCopyOf(e.target.value)}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {label(v.labels)} ({v.country}) — v{v.versionNumber} ·{' '}
                    {tp(`status.${v.status}`)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {start === 'IMPORT' && (
            <Field
              id="rule-set-file"
              label={t('file')}
              error={fileError ?? undefined}
              hint={t('fileHint')}
            >
              <Input
                id="rule-set-file"
                type="file"
                accept="application/json,.json"
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              id="rule-set-country"
              label={t('country')}
              error={installed.has(country) ? t('countryTaken') : undefined}
            >
              <Select
                id="rule-set-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              >
                <option value="">{t('chooseCountry')}</option>
                {(countries.data ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {label(c.labels, c.code)} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="rule-set-currency" label={t('currency')} hint={t('currencyHint')}>
              <Input
                id="rule-set-currency"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="rule-set-month" label={tp('effectiveMonth')} hint={tp('effectiveHint')}>
              <Input
                id="rule-set-month"
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {(['fr', 'en', 'ar'] as const).map((locale) => (
              <Field key={locale} id={`rule-set-name-${locale}`} label={t(`name_${locale}`)}>
                <Input
                  id={`rule-set-name-${locale}`}
                  dir={locale === 'ar' ? 'rtl' : 'ltr'}
                  value={labels[locale]}
                  onChange={(e) => setLabels({ ...labels, [locale]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
            {t('warning')}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Téléchargement d'un fichier JSON (export d'une version des règles) */
export function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
