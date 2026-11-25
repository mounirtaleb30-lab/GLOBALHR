'use client';

import type {
  DeclarationCalendar,
  DeclarationSettings,
  DeclarationType,
  PayrollDeclaration,
  PayrollExportTemplate,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, FileDown, FileUp, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { api, apiBlob } from '@/lib/api-client';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { usePayrollFormat } from './format';

const D = '/api/v1/payroll/declarations';
const keys = {
  all: ['tenant', 'payroll', 'declarations'] as const,
  calendar: (year: number) => ['tenant', 'payroll', 'declarations', 'calendar', year] as const,
  one: (id: string) => ['tenant', 'payroll', 'declarations', 'one', id] as const,
  settings: ['tenant', 'payroll', 'declarations', 'settings'] as const,
};
const post = <T,>(path: string, body?: object) =>
  api<T>(path, { method: 'POST', ...(body ? { body } : {}) });
const TONE = { DRAFT: 'warning', CHECKED: 'brand', FILED: 'success', PAID: 'success' } as const;
const TYPES: DeclarationType[] = ['CNSS_MONTHLY', 'IR_MONTHLY', 'IR_ANNUAL'];
const thisYear = () => new Date().getUTCFullYear();
const today = () => new Date().toISOString().slice(0, 10);

function useRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: keys.all });
}

// ---- Fiche d'une déclaration -------------------------------------------------------------------
function DeclarationDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('payroll.declarations');
  const tc = useTranslations('common');
  const { amount } = usePayrollFormat();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const declaration = useQuery({
    queryKey: keys.one(id),
    queryFn: () => api<PayrollDeclaration>(`${D}/${id}`),
  });
  const [mode, setMode] = useState<'file' | 'pay' | null>(null);
  const [reference, setReference] = useState('');
  const [on, setOn] = useState(today());
  const [comment, setComment] = useState('');
  const [paid, setPaid] = useState('');
  const act = useMutation({
    mutationFn: (fn: () => Promise<PayrollDeclaration>) => fn(),
    onSuccess: (d) => {
      queryClient.setQueryData(keys.one(d.id), d);
      refresh();
      toast.success(t('saved'));
      setMode(null);
      if (d.id !== id) onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = declaration.data;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    // Fichier CNSS : texte Latin-1 en largeur fixe
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file, 'ISO-8859-1');
    });
    act.mutate(() => post<PayrollDeclaration>(`${D}/${id}/preestablished`, { content }));
  };
  const download = async () => {
    try {
      const { blob, fileName } = await apiBlob(`${D}/${id}/download`);
      saveAs(blob, fileName || d?.file?.name || 'declaration.txt');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={
          d
            ? t('title', { type: t(`type.${d.type}`), period: d.period, company: d.company.code })
            : '…'
        }
        closeLabel={tc('close')}
      >
        {d && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={TONE[d.status]}>{t(`status.${d.status}`)}</Badge>
              {d.version > 1 && (
                <Badge tone="neutral">{t('amending', { version: d.version })}</Badge>
              )}
              {d.overdue && <Badge tone="destructive">{t('overdue')}</Badge>}
              {d.outdated && <Badge tone="warning">{t('outdated')}</Badge>}
              <span className="text-muted-foreground">
                {t('due', { date: format.date(d.dueDate) })}
              </span>
            </div>
            <dl className="grid gap-3 sm:grid-cols-4">
              {[
                [t('employees'), String(d.summary.employees)],
                [t(`base.${d.type}`), amount(d.summary.base, d.currency)],
                [t('employeeShare'), amount(d.summary.employee, d.currency)],
                [t('total'), amount(d.summary.total, d.currency)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {d.summary.components.length > 0 && (
              <table className="w-full text-xs">
                <caption className="sr-only">{t('components')}</caption>
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">{t('component')}</th>
                    <th className="py-1 text-end font-medium">{t('baseShort')}</th>
                    <th className="py-1 text-end font-medium">{t('employeeShare')}</th>
                    <th className="py-1 text-end font-medium">{t('employerShare')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {d.summary.components.map((c) => (
                    <tr key={c.code}>
                      <td className="py-1 font-mono">{c.code}</td>
                      <td className="py-1 text-end tabular-nums">{amount(c.base)}</td>
                      <td className="py-1 text-end tabular-nums">{amount(c.employee)}</td>
                      <td className="py-1 text-end tabular-nums">{amount(c.employer)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {d.issues.length > 0 && (
              <ul className="space-y-1">
                {d.issues.map((i, n) => (
                  <li
                    key={n}
                    className={cn(
                      'flex items-start gap-2 text-xs',
                      i.blocking ? 'text-destructive' : 'text-warning',
                    )}
                  >
                    <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {t(`issue.${i.code}`)}
                      {i.employee && ` — ${i.employee}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {d.preestablished && (
              <p className="text-xs text-muted-foreground">
                {t('preestablishedSummary', {
                  entries: d.preestablished.entries,
                  matched: d.preestablished.matched,
                  notListed: d.preestablished.notListed.length,
                  notPaid: d.preestablished.notPaid.length,
                })}
              </p>
            )}
            {d.filedAt && (
              <p className="text-xs">
                {t('filedInfo', {
                  date: format.date(d.filedAt),
                  reference: d.filingReference ?? '',
                })}
                {d.paidAt &&
                  ` · ${t('paidInfo', { date: format.date(d.paidAt), reference: d.paymentReference ?? '', amount: amount(d.paidAmount, d.currency) })}`}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {d.file && (
                <Button size="sm" variant="outline" onClick={() => void download()}>
                  <FileDown aria-hidden />
                  {t('download', { name: d.file.name })}
                </Button>
              )}
              {(d.status === 'DRAFT' || d.status === 'CHECKED') && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate(() =>
                        post<PayrollDeclaration>(D, {
                          companyId: d.company.id,
                          type: d.type,
                          period: d.period,
                        }),
                      )
                    }
                  >
                    <RefreshCw aria-hidden />
                    {t('recompute')}
                  </Button>
                  {d.type === 'CNSS_MONTHLY' && (
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                      <FileUp aria-hidden className="size-4" />
                      {t('preestablished')}
                      <input
                        type="file"
                        className="sr-only"
                        accept=".txt,.dat,text/plain"
                        onChange={(e) => void upload(e.target.files?.[0])}
                      />
                    </label>
                  )}
                </>
              )}
              {d.status === 'CHECKED' && (
                <Button size="sm" onClick={() => setMode('file')}>
                  {t('markFiled')}
                </Button>
              )}
              {d.status === 'FILED' && (
                <Button
                  size="sm"
                  onClick={() => {
                    setPaid(d.summary.total);
                    setMode('pay');
                  }}
                >
                  {t('markPaid')}
                </Button>
              )}
              {d.outdated && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => act.mutate(() => post<PayrollDeclaration>(`${D}/${d.id}/amend`))}
                >
                  {t('amend')}
                </Button>
              )}
            </div>
            {mode && (
              <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                <Field
                  id="dc-ref"
                  label={mode === 'file' ? t('filingReference') : t('paymentReference')}
                >
                  <Input
                    id="dc-ref"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
                <Field id="dc-on" label={mode === 'file' ? t('filedOn') : t('paidOn')}>
                  <Input
                    id="dc-on"
                    type="date"
                    value={on}
                    onChange={(e) => setOn(e.target.value)}
                  />
                </Field>
                {mode === 'pay' ? (
                  <Field id="dc-amount" label={t('amount')}>
                    <Input id="dc-amount" value={paid} onChange={(e) => setPaid(e.target.value)} />
                  </Field>
                ) : (
                  <Field id="dc-comment" label={t('comment')}>
                    <Textarea
                      id="dc-comment"
                      rows={1}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                  </Field>
                )}
                <div className="sm:col-span-3">
                  <Button
                    size="sm"
                    disabled={act.isPending || reference.trim().length < 2}
                    onClick={() =>
                      act.mutate(() =>
                        mode === 'file'
                          ? post<PayrollDeclaration>(`${D}/${d.id}/file`, {
                              reference: reference.trim(),
                              filedOn: on,
                              comment: comment.trim() || null,
                            })
                          : post<PayrollDeclaration>(`${D}/${d.id}/pay`, {
                              reference: reference.trim(),
                              paidOn: on,
                              amount: paid.replace(',', '.'),
                            }),
                      )
                    }
                  >
                    {tc('save')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- Paramètres ---------------------------------------------------------------------------------
function SettingsCard() {
  const t = useTranslations('payroll.declarations');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: () => api<DeclarationSettings>(`${D}/settings`),
  });
  const templates = useQuery({
    queryKey: ['tenant', 'payroll', 'export-templates'],
    queryFn: () => api<PayrollExportTemplate[]>('/api/v1/payroll/export-templates'),
  });
  const [draft, setDraft] = useState<DeclarationSettings | null>(null);
  const s = draft ?? settings.data ?? null;
  const save = useMutation({
    mutationFn: () =>
      api<DeclarationSettings>(`${D}/settings`, {
        method: 'PUT',
        body: {
          dueRules: s!.dueRules,
          reminderDays: s!.reminderDays,
          templates: s!.templates,
          socialComponents: s!.socialComponents,
          taxComponents: s!.taxComponents,
          preestablishedLayout: s!.preestablishedLayout,
        },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(keys.settings, saved);
      setDraft(null);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!s) return null;
  const set = (patch: Partial<DeclarationSettings>) => setDraft({ ...s, ...patch });
  const declarationTemplates = (templates.data ?? []).filter(
    (x) => x.kind === 'DECLARATION' && x.active,
  );
  const layout = s.preestablishedLayout;
  const pos = (key: 'recordType' | 'number' | 'name', field: 'start' | 'length', value: number) =>
    set({ preestablishedLayout: { ...layout, [key]: { ...layout[key], [field]: value } } });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settingsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">{t('settingsIntro')}</p>
        <table className="w-full">
          <caption className="sr-only">{t('settingsTitle')}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-start font-medium">{t('declaration')}</th>
              <th className="py-1 text-start font-medium">{t('monthOffset')}</th>
              <th className="py-1 text-start font-medium">{t('dueDay')}</th>
              <th className="py-1 text-start font-medium">{t('fileTemplate')}</th>
            </tr>
          </thead>
          <tbody>
            {TYPES.map((type) => (
              <tr key={type}>
                <td className="py-1 pe-2">{t(`type.${type}`)}</td>
                <td className="py-1 pe-2">
                  <Input
                    aria-label={`${t('monthOffset')} — ${t(`type.${type}`)}`}
                    type="number"
                    min={0}
                    max={12}
                    value={s.dueRules[type].monthOffset}
                    onChange={(e) =>
                      set({
                        dueRules: {
                          ...s.dueRules,
                          [type]: { ...s.dueRules[type], monthOffset: Number(e.target.value) },
                        },
                      })
                    }
                  />
                </td>
                <td className="py-1 pe-2">
                  <Input
                    aria-label={`${t('dueDay')} — ${t(`type.${type}`)}`}
                    type="number"
                    min={1}
                    max={31}
                    value={s.dueRules[type].day}
                    onChange={(e) =>
                      set({
                        dueRules: {
                          ...s.dueRules,
                          [type]: { ...s.dueRules[type], day: Number(e.target.value) },
                        },
                      })
                    }
                  />
                </td>
                <td className="py-1">
                  <Select
                    aria-label={`${t('fileTemplate')} — ${t(`type.${type}`)}`}
                    value={s.templates[type] ?? ''}
                    onChange={(e) =>
                      set({ templates: { ...s.templates, [type]: e.target.value || null } })
                    }
                  >
                    <option value="">{t('noFile')}</option>
                    {declarationTemplates.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.code}
                      </option>
                    ))}
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">{t('templatesHint')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="ds-reminder" label={t('reminderDays')}>
            <Input
              id="ds-reminder"
              type="number"
              min={0}
              max={60}
              value={s.reminderDays}
              onChange={(e) => set({ reminderDays: Number(e.target.value) })}
            />
          </Field>
          <Field id="ds-social" label={t('socialComponents')} hint={t('componentsHint')}>
            <Input
              id="ds-social"
              dir="ltr"
              value={s.socialComponents.join(', ')}
              onChange={(e) =>
                set({
                  socialComponents: e.target.value
                    .split(/[\s,]+/)
                    .filter(Boolean)
                    .map((v) => v.toUpperCase()),
                })
              }
            />
          </Field>
          <Field id="ds-tax" label={t('taxComponents')} hint={t('componentsHint')}>
            <Input
              id="ds-tax"
              dir="ltr"
              value={s.taxComponents.join(', ')}
              onChange={(e) =>
                set({
                  taxComponents: e.target.value
                    .split(/[\s,]+/)
                    .filter(Boolean)
                    .map((v) => v.toUpperCase()),
                })
              }
            />
          </Field>
        </div>
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-medium">{t('layoutTitle')}</legend>
          {(['recordType', 'number', 'name'] as const).map((key) => (
            <div key={key} className="grid grid-cols-2 gap-2">
              <Field id={`ds-${key}-start`} label={t(`layout.${key}`)}>
                <Input
                  id={`ds-${key}-start`}
                  type="number"
                  min={1}
                  value={layout[key].start}
                  onChange={(e) => pos(key, 'start', Number(e.target.value))}
                />
              </Field>
              <Field id={`ds-${key}-length`} label={t('length')}>
                <Input
                  id={`ds-${key}-length`}
                  type="number"
                  min={1}
                  value={layout[key].length}
                  onChange={(e) => pos(key, 'length', Number(e.target.value))}
                />
              </Field>
            </div>
          ))}
        </fieldset>
        <p className="text-xs text-muted-foreground">
          {t('layoutHint', { value: layout.recordType.value })}
        </p>
        <Button disabled={save.isPending || !draft} onClick={() => save.mutate()}>
          {tc('save')}
        </Button>
      </CardContent>
    </Card>
  );
}

// ---- Onglet --------------------------------------------------------------------------------------
export function DeclarationsPanel() {
  const t = useTranslations('payroll.declarations');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [year, setYear] = useState(thisYear());
  const [open, setOpen] = useState<string | null>(null);
  const calendar = useQuery({
    queryKey: keys.calendar(year),
    queryFn: () => api<DeclarationCalendar>(`${D}/calendar?year=${year}`),
  });
  const prepare = useMutation({
    mutationFn: (e: DeclarationCalendar[number]) =>
      post<PayrollDeclaration>(D, { companyId: e.company.id, type: e.type, period: e.period }),
    onSuccess: (d) => {
      refresh();
      setOpen(d.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = calendar.data ?? [];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <CalendarClock aria-hidden className="size-4 text-link" />
            {t('calendarTitle')}
          </CardTitle>
          <Field id="dc-year" label={t('year')}>
            <Select id="dc-year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[thisYear() - 1, thisYear(), thisYear() + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">{t('intro')}</p>
          {calendar.data && rows.length === 0 && (
            <p className="text-muted-foreground">{t('empty')}</p>
          )}
          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full">
                <caption className="sr-only">{t('calendarTitle')}</caption>
                <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{t('dueDate')}</th>
                    <th className="px-3 py-2 text-start font-medium">{t('declaration')}</th>
                    <th className="px-3 py-2 text-start font-medium">{t('period')}</th>
                    <th className="px-3 py-2 text-start font-medium">{t('company')}</th>
                    <th className="px-3 py-2 text-start font-medium">{t('state')}</th>
                    <th className="px-3 py-2">
                      <span className="sr-only">{t('actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={`${e.company.id}-${e.type}-${e.period}`} className="border-t">
                      <td
                        className={cn(
                          'px-3 py-2 tabular-nums',
                          e.overdue && 'font-medium text-destructive',
                        )}
                      >
                        {format.date(e.dueDate)}
                      </td>
                      <td className="px-3 py-2">{t(`type.${e.type}`)}</td>
                      <td className="px-3 py-2 tabular-nums">{e.period}</td>
                      <td className="px-3 py-2">{e.company.code}</td>
                      <td className="px-3 py-2">
                        <span className="flex flex-wrap gap-1">
                          {e.declaration ? (
                            <Badge tone={TONE[e.declaration.status]}>
                              {t(`status.${e.declaration.status}`)}
                            </Badge>
                          ) : (
                            <Badge tone="neutral">{e.ready ? t('toPrepare') : t('notReady')}</Badge>
                          )}
                          {e.overdue && <Badge tone="destructive">{t('overdue')}</Badge>}
                          {e.declaration?.outdated && <Badge tone="warning">{t('outdated')}</Badge>}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-end">
                        {e.declaration ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setOpen(e.declaration!.id)}
                          >
                            {t('open')}
                          </Button>
                        ) : (
                          e.ready && (
                            <Button
                              size="sm"
                              disabled={prepare.isPending}
                              onClick={() => prepare.mutate(e)}
                            >
                              {t('prepare')}
                            </Button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      <SettingsCard />
      {open && <DeclarationDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
