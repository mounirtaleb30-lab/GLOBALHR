'use client';

import {
  DEFAULT_PAYSLIP_SETTINGS,
  PAYSLIP_EMPLOYEE_FIELDS,
  PAYSLIP_LANGUAGES,
  type PayrollRuleSet,
  type PayslipTemplate,
  type PayslipTemplateSettings,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { openPdf } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';

type Toggle =
  | 'showLogo'
  | 'showBases'
  | 'showZeroLines'
  | 'showInformationLines'
  | 'showEmployerContributions'
  | 'showCumulatives';
const TOGGLES: Toggle[] = [
  'showLogo',
  'showBases',
  'showZeroLines',
  'showInformationLines',
  'showEmployerContributions',
  'showCumulatives',
];

/**
 * Modèles de bulletin (ADR-064) : réglages guidés par pays ou propres à une société
 * (prioritaire). Sans modèle : réglages par défaut. Le modèle est figé dans la période à sa
 * clôture : le modifier ensuite ne change pas les bulletins déjà clôturés.
 */
export function PayslipTemplates({ ruleSets }: { ruleSets: PayrollRuleSet[] }) {
  const t = useTranslations('payroll.payslips');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const { dateTime } = useFormatDate();
  const [editing, setEditing] = useState<PayslipTemplate | 'new' | null>(null);
  const templates = useQuery({
    queryKey: payrollKeys.payslipTemplates,
    queryFn: payrollApi.payslipTemplates,
  });
  const manageable = ruleSets.filter((s) => s.canManage);
  const refresh = () => queryClient.invalidateQueries({ queryKey: payrollKeys.payslipTemplates });
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {manageable.length > 0 && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('create')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
        {templates.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(templates.error)}
          </p>
        )}
        {templates.data && templates.data.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        )}
        {templates.data && templates.data.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('title')}</caption>
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('name')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('appliesTo')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('language')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('updatedAt')}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {templates.data.map((tpl) => (
                  <tr key={tpl.id} className="border-t">
                    <td className="px-3 py-2 font-medium">{tpl.name}</td>
                    <td className="px-3 py-2">
                      {tpl.company ? (
                        <>
                          {tpl.company.legalName}{' '}
                          <Badge tone="neutral">{t('companyTemplate')}</Badge>
                        </>
                      ) : (
                        <>
                          {tpl.countryCode} <Badge tone="neutral">{t('countryTemplate')}</Badge>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2">{t(`languages.${tpl.settings.language}`)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{dateTime(tpl.updatedAt)}</td>
                    <td className="px-3 py-2 text-end">
                      <span className="inline-flex gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={
                            tpl.canManage
                              ? t('editOf', { name: tpl.name })
                              : t('viewOf', { name: tpl.name })
                          }
                          onClick={() => setEditing(tpl)}
                        >
                          {tpl.canManage ? <Pencil aria-hidden /> : <Eye aria-hidden />}
                        </Button>
                        {tpl.canManage && (
                          <ConfirmDialog
                            trigger={(open) => (
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={t('deleteOf', { name: tpl.name })}
                                onClick={open}
                              >
                                <Trash2 aria-hidden />
                              </Button>
                            )}
                            title={t('deleteTitle')}
                            description={t('deleteIntro')}
                            confirmLabel={t('delete')}
                            destructive
                            onConfirm={async () => {
                              try {
                                await payrollApi.deletePayslipTemplate(tpl.id);
                                toast.success(t('deleted'));
                                await refresh();
                              } catch (e) {
                                toast.error(errorMessage(e));
                                throw e;
                              }
                            }}
                          />
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {editing && (
        <TemplateDialog
          template={editing === 'new' ? null : editing}
          ruleSets={editing === 'new' ? manageable : ruleSets}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            toast.success(t('saved'));
            await refresh();
          }}
        />
      )}
    </Card>
  );
}

function TemplateDialog({
  template,
  ruleSets,
  onClose,
  onSaved,
}: {
  template: PayslipTemplate | null;
  ruleSets: PayrollRuleSet[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.payslips');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const readOnly = template !== null && !template.canManage;
  const countries = [...new Set(ruleSets.map((s) => s.countryCode))].sort();
  const [countryCode, setCountryCode] = useState(template?.countryCode ?? countries[0] ?? '');
  const [companyId, setCompanyId] = useState(template?.company?.id ?? '');
  const [name, setName] = useState(template?.name ?? '');
  const [settings, setSettings] = useState<PayslipTemplateSettings>(
    template?.settings ?? DEFAULT_PAYSLIP_SETTINGS,
  );
  const [previewing, setPreviewing] = useState(false);
  const set = <K extends keyof PayslipTemplateSettings>(
    key: K,
    value: PayslipTemplateSettings[K],
  ) => setSettings((s) => ({ ...s, [key]: value }));

  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
    enabled: template === null,
  });
  // Rubriques du pays (dernière version) : pour choisir celles à masquer
  const ruleSet = ruleSets.find((s) => s.countryCode === countryCode);
  const versionId = ruleSet?.versions[0]?.id;
  const version = useQuery({
    queryKey: payrollKeys.version(versionId ?? ''),
    queryFn: () => payrollApi.version(versionId!),
    enabled: !!versionId,
  });
  const identifiersValid = settings.employerIdentifiers.every(
    (i) => i.label.trim() !== '' && i.value.trim() !== '',
  );
  const valid = name.trim() !== '' && countryCode !== '' && identifiersValid;

  const save = useMutation({
    mutationFn: () =>
      template
        ? payrollApi.updatePayslipTemplate(template.id, {
            name: name.trim(),
            settings,
            version: template.version,
          })
        : payrollApi.createPayslipTemplate({
            countryCode,
            companyId: companyId || null,
            name: name.trim(),
            settings,
          }),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const preview = () => {
    setPreviewing(true);
    payrollApi
      .previewPayslip({ countryCode, companyId: companyId || null, settings })
      .then(({ blob, fileName }) => openPdf(blob, fileName))
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setPreviewing(false));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={template ? template.name : t('create')}
        description={t('editorIntro')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <fieldset disabled={readOnly} className="max-h-[65vh] space-y-5 overflow-y-auto pe-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="tpl-name" label={t('name')}>
              <Input
                id="tpl-name"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field id="tpl-language" label={t('language')}>
              <Select
                id="tpl-language"
                value={settings.language}
                onChange={(e) =>
                  set('language', e.target.value as PayslipTemplateSettings['language'])
                }
              >
                {PAYSLIP_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {t(`languages.${l}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="tpl-country" label={t('country')}>
              <Select
                id="tpl-country"
                value={countryCode}
                disabled={template !== null}
                onChange={(e) => {
                  setCountryCode(e.target.value);
                  setCompanyId('');
                }}
              >
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="tpl-company" label={t('company')} hint={t('companyHint')}>
              <Select
                id="tpl-company"
                value={companyId}
                disabled={template !== null}
                onChange={(e) => setCompanyId(e.target.value)}
              >
                <option value="">{t('allCompanies')}</option>
                {template?.company && (
                  <option value={template.company.id}>{template.company.legalName}</option>
                )}
                {(companies.data?.data ?? [])
                  .filter((c) => c.countryCode === countryCode)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legalName} ({c.code})
                    </option>
                  ))}
              </Select>
            </Field>
          </div>

          <section aria-labelledby="tpl-display" className="space-y-2">
            <h3 id="tpl-display" className="text-sm font-semibold">
              {t('display')}
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {TOGGLES.map((key) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    onChange={(e) => set(key, e.target.checked)}
                  />
                  {t(`toggles.${key}`)}
                </label>
              ))}
            </div>
          </section>

          <section aria-labelledby="tpl-employer" className="space-y-2">
            <h3 id="tpl-employer" className="text-sm font-semibold">
              {t('employerIdentifiers')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('employerIdentifiersHint')}</p>
            {settings.employerIdentifiers.map((item, index) => (
              <div key={index} className="flex items-end gap-2">
                <Field id={`tpl-id-label-${index}`} label={t('identifierLabel')} className="flex-1">
                  <Input
                    id={`tpl-id-label-${index}`}
                    maxLength={60}
                    value={item.label}
                    onChange={(e) =>
                      set(
                        'employerIdentifiers',
                        settings.employerIdentifiers.map((x, i) =>
                          i === index ? { ...x, label: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </Field>
                <Field id={`tpl-id-value-${index}`} label={t('identifierValue')} className="flex-1">
                  <Input
                    id={`tpl-id-value-${index}`}
                    maxLength={120}
                    value={item.value}
                    onChange={(e) =>
                      set(
                        'employerIdentifiers',
                        settings.employerIdentifiers.map((x, i) =>
                          i === index ? { ...x, value: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </Field>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('removeIdentifier')}
                  onClick={() =>
                    set(
                      'employerIdentifiers',
                      settings.employerIdentifiers.filter((_, i) => i !== index),
                    )
                  }
                >
                  <X aria-hidden />
                </Button>
              </div>
            ))}
            {settings.employerIdentifiers.length < 8 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  set('employerIdentifiers', [
                    ...settings.employerIdentifiers,
                    { label: '', value: '' },
                  ])
                }
              >
                <Plus aria-hidden />
                {t('addIdentifier')}
              </Button>
            )}
          </section>

          <section aria-labelledby="tpl-employee" className="space-y-2">
            <h3 id="tpl-employee" className="text-sm font-semibold">
              {t('employeeFields')}
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {PAYSLIP_EMPLOYEE_FIELDS.map((field) => (
                <label key={field} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings.employeeFields.includes(field)}
                    onChange={(e) =>
                      set(
                        'employeeFields',
                        e.target.checked
                          ? PAYSLIP_EMPLOYEE_FIELDS.filter(
                              (f) => f === field || settings.employeeFields.includes(f),
                            )
                          : settings.employeeFields.filter((f) => f !== field),
                      )
                    }
                  />
                  {t(`fields.${field}`)}
                </label>
              ))}
            </div>
          </section>

          <section aria-labelledby="tpl-hidden" className="space-y-2">
            <h3 id="tpl-hidden" className="text-sm font-semibold">
              {t('hiddenComponents')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('hiddenComponentsHint')}</p>
            {version.data ? (
              <div className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
                {version.data.content.components.map((c) => (
                  <label key={c.code} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={settings.hiddenComponents.includes(c.code)}
                      onChange={(e) =>
                        set(
                          'hiddenComponents',
                          e.target.checked
                            ? [...settings.hiddenComponents, c.code]
                            : settings.hiddenComponents.filter((x) => x !== c.code),
                        )
                      }
                    />
                    <span>
                      {label(c.label)} <code className="text-muted-foreground">{c.code}</code>
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {versionId ? tc('loading') : t('noRules')}
              </p>
            )}
          </section>

          <Field id="tpl-legal" label={t('legalMentions')} hint={t('legalMentionsHint')}>
            <Textarea
              id="tpl-legal"
              rows={3}
              maxLength={1500}
              value={settings.legalMentions}
              onChange={(e) => set('legalMentions', e.target.value)}
            />
          </Field>
          <Field id="tpl-footer" label={t('footer')}>
            <Input
              id="tpl-footer"
              maxLength={300}
              value={settings.footer}
              onChange={(e) => set('footer', e.target.value)}
            />
          </Field>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {readOnly ? tc('close') : tc('cancel')}
          </Button>
          <Button
            variant="outline"
            disabled={!countryCode || !identifiersValid || previewing}
            onClick={preview}
          >
            <Eye aria-hidden />
            {t('preview')}
          </Button>
          {!readOnly && (
            <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
              {tc('save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
