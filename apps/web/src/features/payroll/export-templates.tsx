'use client';

import {
  EXPORT_DATE_FORMATS,
  EXPORT_EMPLOYEE_VARIABLES,
  EXPORT_ENCODINGS,
  EXPORT_ENTRY_VARIABLES,
  EXPORT_FIELD_TYPES,
  EXPORT_FILE_VARIABLES,
  EXPORT_SEPARATORS,
  type ExportField,
  type ExportRecord,
  PAYROLL_EXPORT_FORMATS,
  PAYROLL_EXPORT_KINDS,
  PAYROLL_EXPORT_ROWS,
  type PayrollExportDefinition,
  type PayrollExportKind,
  type PayrollExportLibraryItem,
  type PayrollExportTemplate,
  type PayrollRuleSet,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, BookOpen, Eye, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { type PayrollExportPreview, payrollApi, payrollKeys } from './api';

const NEW_DEFINITION: PayrollExportDefinition = {
  format: 'CSV',
  rows: 'EMPLOYEES',
  encoding: 'UTF8_BOM',
  lineEnding: 'CRLF',
  fileName: 'concat("export-", COMPANY_CODE, "-", PERIOD, ".csv")',
  csv: { separator: ';', quoteAll: false, headerRow: true },
  filter: 'NET_PAY > 0',
  headers: [],
  rowRecords: [
    {
      name: 'Ligne',
      fields: [
        { label: 'Matricule', value: 'EMPLOYEE_NUMBER', type: 'TEXT' },
        { label: 'Net à payer', value: 'NET_PAY', type: 'AMOUNT', decimals: 2 },
      ],
    },
  ],
  footers: [],
  parameters: [],
};

/**
 * Modèles d'export de paie (ADR-065) : virements, écritures comptables, déclarations — format,
 * enregistrements et champs calculés, paramétrables par pays ou par société. Les modèles de la
 * bibliothèque sont des points de départ À VÉRIFIER.
 */
export function PayrollExportTemplates({ ruleSets }: { ruleSets: PayrollRuleSet[] }) {
  const t = useTranslations('payroll.exports');
  const can = useCan();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const [editing, setEditing] = useState<PayrollExportTemplate | 'new' | null>(null);
  const [library, setLibrary] = useState(false);
  const templates = useQuery({
    queryKey: payrollKeys.exportTemplates,
    queryFn: payrollApi.exportTemplates,
  });
  const countries = [...new Set(ruleSets.map((s) => s.countryCode))].sort();
  const manage = can('payroll.export:manage');
  const refresh = () => queryClient.invalidateQueries({ queryKey: payrollKeys.exportTemplates });
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {manage && countries.length > 0 && (
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setLibrary(true)}>
              <BookOpen aria-hidden />
              {t('fromLibrary')}
            </Button>
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('create')}
            </Button>
          </span>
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
                    {t('kind')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('appliesTo')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('format')}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {templates.data.map((tpl) => (
                  <tr key={tpl.id} className="border-t">
                    <td className="px-3 py-2">
                      <span className="font-medium">{tpl.name}</span>{' '}
                      <code className="text-xs text-muted-foreground">{tpl.code}</code>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {!tpl.active && <Badge tone="neutral">{t('inactive')}</Badge>}
                        {tpl.sourceLibrary && <Badge tone="warning">{t('toVerify')}</Badge>}
                      </span>
                    </td>
                    <td className="px-3 py-2">{t(`kinds.${tpl.kind}`)}</td>
                    <td className="px-3 py-2">
                      {tpl.company ? tpl.company.legalName : tpl.countryCode}
                    </td>
                    <td className="px-3 py-2">{t(`formats.${tpl.definition.format}`)}</td>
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
                                await payrollApi.deleteExportTemplate(tpl.id);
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
      {library && (
        <LibraryDialog
          countries={countries}
          onClose={() => setLibrary(false)}
          onInstalled={async (tpl) => {
            setLibrary(false);
            toast.success(t('installed'));
            await refresh();
            setEditing(tpl);
          }}
        />
      )}
      {editing && (
        <EditorDialog
          template={editing === 'new' ? null : editing}
          countries={countries}
          ruleSets={ruleSets}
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

function LibraryDialog({
  countries,
  onClose,
  onInstalled,
}: {
  countries: string[];
  onClose: () => void;
  onInstalled: (tpl: PayrollExportTemplate) => Promise<void>;
}) {
  const t = useTranslations('payroll.exports');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const library = useQuery({
    queryKey: payrollKeys.exportLibrary,
    queryFn: payrollApi.exportLibrary,
  });
  const [chosen, setChosen] = useState<PayrollExportLibraryItem | null>(null);
  const [countryCode, setCountryCode] = useState(countries[0] ?? '');
  const [code, setCode] = useState('');
  const available = (item: PayrollExportLibraryItem) =>
    item.countryCode === null || countries.includes(item.countryCode);
  const choose = (item: PayrollExportLibraryItem) => {
    const country = item.countryCode ?? countryCode;
    setChosen(item);
    setCountryCode(country);
    setCode(`${item.code}_${country}`.slice(0, 40));
  };
  const install = useMutation({
    mutationFn: () =>
      payrollApi.installExport({ libraryCode: chosen!.code, countryCode, companyId: null, code }),
    onSuccess: onInstalled,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('fromLibrary')}
        description={t('libraryIntro')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pe-1">
          {(library.data ?? []).filter(available).map((item) => (
            <label
              key={item.code}
              className="flex cursor-pointer gap-3 rounded-xl border p-3 has-[:checked]:border-primary"
            >
              <input
                type="radio"
                name="library"
                checked={chosen?.code === item.code}
                onChange={() => choose(item)}
              />
              <span className="space-y-1 text-sm">
                <span className="block font-medium">{label(item.labels)}</span>
                <span className="block text-muted-foreground">{label(item.description)}</span>
                <span className="block rounded-lg bg-warning/10 px-2 py-1 text-xs">
                  <strong>{t('toVerify')} :</strong> {label(item.toVerify)}
                </span>
              </span>
            </label>
          ))}
          {chosen && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="lib-country" label={t('country')}>
                <Select
                  id="lib-country"
                  value={countryCode}
                  disabled={chosen.countryCode !== null}
                  onChange={(e) => {
                    setCountryCode(e.target.value);
                    setCode(`${chosen.code}_${e.target.value}`.slice(0, 40));
                  }}
                >
                  {countries.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="lib-code" label={t('code')} hint={t('codeHint')}>
                <Input
                  id="lib-code"
                  maxLength={40}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
              </Field>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!chosen || !/^[A-Z][A-Z0-9_]{1,39}$/.test(code) || install.isPending}
            onClick={() => install.mutate()}
          >
            {t('install')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditorDialog({
  template,
  countries,
  ruleSets,
  onClose,
  onSaved,
}: {
  template: PayrollExportTemplate | null;
  countries: string[];
  ruleSets: PayrollRuleSet[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.exports');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const readOnly = template !== null && !template.canManage;
  const [countryCode, setCountryCode] = useState(template?.countryCode ?? countries[0] ?? '');
  const [companyId, setCompanyId] = useState(template?.company?.id ?? '');
  const [code, setCode] = useState(template?.code ?? '');
  const [name, setName] = useState(template?.name ?? '');
  const [kind, setKind] = useState<PayrollExportKind>(template?.kind ?? 'BANK_TRANSFER');
  const [active, setActive] = useState(template?.active ?? true);
  const [d, setD] = useState<PayrollExportDefinition>(
    structuredClone(template?.definition ?? NEW_DEFINITION),
  );
  const [preview, setPreview] = useState<PayrollExportPreview | null>(null);
  const set = <K extends keyof PayrollExportDefinition>(
    key: K,
    value: PayrollExportDefinition[K],
  ) => setD((x) => ({ ...x, [key]: value }));
  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
    enabled: template === null,
  });
  const ruleSet = ruleSets.find((s) => s.countryCode === countryCode);
  const versionId = ruleSet?.versions[0]?.id;
  const version = useQuery({
    queryKey: payrollKeys.version(versionId ?? ''),
    queryFn: () => payrollApi.version(versionId!),
    enabled: !!versionId,
  });

  const changeFormat = (format: PayrollExportDefinition['format']) =>
    setD((x) => ({
      ...x,
      format,
      csv:
        format === 'CSV'
          ? (x.csv ?? { separator: ';', quoteAll: false, headerRow: true })
          : undefined,
      xml:
        format === 'XML'
          ? (x.xml ??
            '<?xml version="1.0" encoding="UTF-8"?>\n<Document>\n{{#rows}}  <Ligne>{{ EMPLOYEE_NUMBER }}</Ligne>\n{{/rows}}</Document>\n')
          : undefined,
      rowRecords:
        format === 'XML'
          ? []
          : x.rowRecords.length
            ? format === 'CSV'
              ? x.rowRecords.slice(0, 1)
              : x.rowRecords
            : structuredClone(NEW_DEFINITION.rowRecords),
      headers: format === 'XML' ? [] : x.headers,
      footers: format === 'XML' ? [] : x.footers,
    }));
  const changeRows = (rows: PayrollExportDefinition['rows']) =>
    setD((x) => ({
      ...x,
      rows,
      filter: rows === 'EMPLOYEES' ? x.filter : undefined,
      accounting:
        rows === 'ACCOUNTING_ENTRIES'
          ? (x.accounting ?? {
              groupBy: 'ACCOUNT',
              lines: [
                { source: 'GROSS', amount: 'EMPLOYEE', side: 'DEBIT', account: '', label: '' },
              ],
            })
          : undefined,
    }));

  const save = useMutation({
    mutationFn: () =>
      template
        ? payrollApi.updateExportTemplate(template.id, {
            name: name.trim(),
            kind,
            definition: d,
            active,
            version: template.version,
          })
        : payrollApi.createExportTemplate({
            countryCode,
            companyId: companyId || null,
            code,
            name: name.trim(),
            kind,
            definition: d,
          }),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const runPreview = useMutation({
    mutationFn: () => payrollApi.previewExport({ countryCode, definition: d }),
    onSuccess: setPreview,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid =
    name.trim() !== '' &&
    countryCode !== '' &&
    (template !== null || /^[A-Z][A-Z0-9_]{1,39}$/.test(code));

  const rowVariables = d.rows === 'EMPLOYEES' ? EXPORT_EMPLOYEE_VARIABLES : EXPORT_ENTRY_VARIABLES;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={template ? template.name : t('create')}
        description={t('editorIntro')}
        closeLabel={tc('close')}
        className="max-w-5xl"
      >
        <fieldset disabled={readOnly} className="min-w-0">
          <Tabs defaultValue="general">
            <TabsList>
              <TabsTrigger value="general">{t('tabs.general')}</TabsTrigger>
              <TabsTrigger value="content">{t('tabs.content')}</TabsTrigger>
              {d.rows === 'ACCOUNTING_ENTRIES' && (
                <TabsTrigger value="accounting">{t('tabs.accounting')}</TabsTrigger>
              )}
              <TabsTrigger value="parameters">{t('tabs.parameters')}</TabsTrigger>
              <TabsTrigger value="preview">{t('tabs.preview')}</TabsTrigger>
            </TabsList>
            <div className="max-h-[60vh] overflow-y-auto pe-1 pt-4">
              <TabsContent value="general" className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field id="exp-name" label={t('name')}>
                    <Input
                      id="exp-name"
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </Field>
                  <Field id="exp-code" label={t('code')} hint={t('codeHint')}>
                    <Input
                      id="exp-code"
                      maxLength={40}
                      value={code}
                      disabled={template !== null}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                    />
                  </Field>
                  <Field id="exp-kind" label={t('kind')}>
                    <Select
                      id="exp-kind"
                      value={kind}
                      onChange={(e) => setKind(e.target.value as PayrollExportKind)}
                    >
                      {PAYROLL_EXPORT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`kinds.${k}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="exp-country" label={t('country')}>
                    <Select
                      id="exp-country"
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
                  <Field id="exp-company" label={t('company')}>
                    <Select
                      id="exp-company"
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
                  {template && (
                    <label className="flex items-center gap-2 self-end pb-2 text-sm">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={(e) => setActive(e.target.checked)}
                      />
                      {t('active')}
                    </label>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-4">
                  <Field id="exp-format" label={t('format')}>
                    <Select
                      id="exp-format"
                      value={d.format}
                      onChange={(e) =>
                        changeFormat(e.target.value as PayrollExportDefinition['format'])
                      }
                    >
                      {PAYROLL_EXPORT_FORMATS.map((f) => (
                        <option key={f} value={f}>
                          {t(`formats.${f}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="exp-rows" label={t('rows')}>
                    <Select
                      id="exp-rows"
                      value={d.rows}
                      onChange={(e) =>
                        changeRows(e.target.value as PayrollExportDefinition['rows'])
                      }
                    >
                      {PAYROLL_EXPORT_ROWS.map((r) => (
                        <option key={r} value={r}>
                          {t(`rowKinds.${r}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="exp-encoding" label={t('encoding')}>
                    <Select
                      id="exp-encoding"
                      value={d.encoding}
                      onChange={(e) =>
                        set('encoding', e.target.value as PayrollExportDefinition['encoding'])
                      }
                    >
                      {EXPORT_ENCODINGS.map((x) => (
                        <option key={x} value={x}>
                          {t(`encodings.${x}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="exp-eol" label={t('lineEnding')}>
                    <Select
                      id="exp-eol"
                      value={d.lineEnding}
                      onChange={(e) => set('lineEnding', e.target.value as 'CRLF' | 'LF')}
                    >
                      <option value="CRLF">CRLF (Windows)</option>
                      <option value="LF">LF</option>
                    </Select>
                  </Field>
                </div>
                {d.format === 'CSV' && d.csv && (
                  <div className="flex flex-wrap items-end gap-4">
                    <Field id="exp-sep" label={t('separator')}>
                      <Select
                        id="exp-sep"
                        value={d.csv.separator}
                        onChange={(e) =>
                          set('csv', {
                            ...d.csv!,
                            separator: e.target.value as (typeof EXPORT_SEPARATORS)[number],
                          })
                        }
                      >
                        {EXPORT_SEPARATORS.map((s) => (
                          <option key={s} value={s}>
                            {s === 'TAB' ? t('tab') : s}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <label className="flex items-center gap-2 pb-2 text-sm">
                      <input
                        type="checkbox"
                        checked={d.csv.headerRow}
                        onChange={(e) => set('csv', { ...d.csv!, headerRow: e.target.checked })}
                      />
                      {t('headerRow')}
                    </label>
                    <label className="flex items-center gap-2 pb-2 text-sm">
                      <input
                        type="checkbox"
                        checked={d.csv.quoteAll}
                        onChange={(e) => set('csv', { ...d.csv!, quoteAll: e.target.checked })}
                      />
                      {t('quoteAll')}
                    </label>
                  </div>
                )}
                <Field id="exp-filename" label={t('fileName')} hint={t('fileNameHint')}>
                  <Input
                    id="exp-filename"
                    className="font-mono text-xs"
                    value={d.fileName}
                    onChange={(e) => set('fileName', e.target.value)}
                  />
                </Field>
                {d.rows === 'EMPLOYEES' && (
                  <Field id="exp-filter" label={t('filter')} hint={t('filterHint')}>
                    <Input
                      id="exp-filter"
                      className="font-mono text-xs"
                      value={d.filter ?? ''}
                      onChange={(e) => set('filter', e.target.value || undefined)}
                    />
                  </Field>
                )}
              </TabsContent>

              <TabsContent value="content" className="space-y-4">
                <details className="rounded-xl border p-3 text-xs">
                  <summary className="cursor-pointer font-medium">{t('variables')}</summary>
                  <p className="mt-2 text-muted-foreground">{t('variablesFile')}</p>
                  <p className="font-mono">
                    {EXPORT_FILE_VARIABLES.map((v) => v.name).join(' · ')}
                  </p>
                  <p className="mt-2 text-muted-foreground">{t('variablesRow')}</p>
                  <p className="font-mono">{rowVariables.map((v) => v.name).join(' · ')}</p>
                  {d.rows === 'EMPLOYEES' && (
                    <>
                      <p className="mt-2 text-muted-foreground">{t('variablesComponents')}</p>
                      <p className="font-mono">
                        {(version.data?.content.components ?? [])
                          .map((c) => `C_${c.code}`)
                          .join(' · ') || '—'}
                      </p>
                      <p className="mt-2 text-muted-foreground">{t('variablesInputs')}</p>
                      <p className="font-mono">
                        {(version.data?.content.inputs ?? [])
                          .filter((i) => i.type === 'number')
                          .map((i) => `IN_${i.code}`)
                          .join(' · ') || '—'}
                      </p>
                    </>
                  )}
                  <p className="mt-2 text-muted-foreground">{t('variablesFunctions')}</p>
                </details>
                {d.format === 'XML' ? (
                  <Field id="exp-xml" label={t('xml')} hint={t('xmlHint')}>
                    <code className="block text-xs text-muted-foreground">
                      {'{{ NET_PAY }}   {{#rows}} … {{/rows}}'}
                    </code>
                    <Textarea
                      id="exp-xml"
                      rows={18}
                      className="font-mono text-xs"
                      value={d.xml ?? ''}
                      onChange={(e) => set('xml', e.target.value)}
                    />
                  </Field>
                ) : (
                  <>
                    <RecordsEditor
                      title={t('headers')}
                      hint={t('headersHint')}
                      records={d.headers}
                      fixed={d.format === 'FIXED'}
                      onChange={(headers) => set('headers', headers)}
                    />
                    <RecordsEditor
                      title={t('rowRecords')}
                      hint={t('rowRecordsHint')}
                      records={d.rowRecords}
                      fixed={d.format === 'FIXED'}
                      single={d.format === 'CSV'}
                      onChange={(rowRecords) => set('rowRecords', rowRecords)}
                    />
                    <RecordsEditor
                      title={t('footers')}
                      hint={t('headersHint')}
                      records={d.footers}
                      fixed={d.format === 'FIXED'}
                      onChange={(footers) => set('footers', footers)}
                    />
                  </>
                )}
              </TabsContent>

              {d.rows === 'ACCOUNTING_ENTRIES' && d.accounting && (
                <TabsContent value="accounting" className="space-y-3">
                  <p className="text-xs text-muted-foreground">{t('accountingIntro')}</p>
                  <Field id="exp-group" label={t('groupBy')}>
                    <Select
                      id="exp-group"
                      value={d.accounting.groupBy}
                      onChange={(e) =>
                        set('accounting', {
                          ...d.accounting!,
                          groupBy: e.target.value as 'ACCOUNT' | 'EMPLOYEE',
                        })
                      }
                    >
                      <option value="ACCOUNT">{t('groupByAccount')}</option>
                      <option value="EMPLOYEE">{t('groupByEmployee')}</option>
                    </Select>
                  </Field>
                  <div className="overflow-x-auto rounded-xl border">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{t('tabs.accounting')}</caption>
                      <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                        <tr>
                          {['source', 'amountOf', 'side', 'account', 'entryLabel'].map((k) => (
                            <th key={k} scope="col" className="px-2 py-2 text-start font-medium">
                              {t(k)}
                            </th>
                          ))}
                          <th scope="col" className="px-2 py-2">
                            <span className="sr-only">{t('actions')}</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.accounting.lines.map((line, i) => {
                          const update = (patch: Partial<typeof line>) =>
                            set('accounting', {
                              ...d.accounting!,
                              lines: d.accounting!.lines.map((l, j) =>
                                j === i ? { ...l, ...patch } : l,
                              ),
                            });
                          return (
                            <tr key={i} className="border-t">
                              <td className="px-2 py-1">
                                <Input
                                  aria-label={t('source')}
                                  className="font-mono text-xs"
                                  value={line.source}
                                  onChange={(e) => update({ source: e.target.value.toUpperCase() })}
                                />
                              </td>
                              <td className="px-2 py-1">
                                <Select
                                  aria-label={t('amountOf')}
                                  value={line.amount}
                                  onChange={(e) =>
                                    update({ amount: e.target.value as 'EMPLOYEE' | 'EMPLOYER' })
                                  }
                                >
                                  <option value="EMPLOYEE">{t('employeePart')}</option>
                                  <option value="EMPLOYER">{t('employerPart')}</option>
                                </Select>
                              </td>
                              <td className="px-2 py-1">
                                <Select
                                  aria-label={t('side')}
                                  value={line.side}
                                  onChange={(e) =>
                                    update({ side: e.target.value as 'DEBIT' | 'CREDIT' })
                                  }
                                >
                                  <option value="DEBIT">{t('debit')}</option>
                                  <option value="CREDIT">{t('credit')}</option>
                                </Select>
                              </td>
                              <td className="px-2 py-1">
                                <Input
                                  aria-label={t('account')}
                                  value={line.account}
                                  onChange={(e) => update({ account: e.target.value })}
                                />
                              </td>
                              <td className="px-2 py-1">
                                <Input
                                  aria-label={t('entryLabel')}
                                  value={line.label}
                                  onChange={(e) => update({ label: e.target.value })}
                                />
                              </td>
                              <td className="px-2 py-1">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  aria-label={t('removeLine')}
                                  onClick={() =>
                                    set('accounting', {
                                      ...d.accounting!,
                                      lines: d.accounting!.lines.filter((_, j) => j !== i),
                                    })
                                  }
                                >
                                  <X aria-hidden />
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      set('accounting', {
                        ...d.accounting!,
                        lines: [
                          ...d.accounting!.lines,
                          {
                            source: '',
                            amount: 'EMPLOYEE',
                            side: 'CREDIT',
                            account: '',
                            label: '',
                          },
                        ],
                      })
                    }
                  >
                    <Plus aria-hidden />
                    {t('addLine')}
                  </Button>
                </TabsContent>
              )}

              <TabsContent value="parameters" className="space-y-3">
                <p className="text-xs text-muted-foreground">{t('parametersIntro')}</p>
                {d.parameters.map((p, i) => {
                  const update = (patch: Partial<typeof p>) =>
                    set(
                      'parameters',
                      d.parameters.map((x, j) => (j === i ? { ...x, ...patch } : x)),
                    );
                  return (
                    <div key={i} className="flex flex-wrap items-end gap-2">
                      <Field id={`exp-param-code-${i}`} label={t('paramCode')}>
                        <Input
                          id={`exp-param-code-${i}`}
                          className="font-mono text-xs"
                          value={p.code}
                          onChange={(e) => update({ code: e.target.value.toUpperCase() })}
                        />
                      </Field>
                      <Field id={`exp-param-label-${i}`} label={t('paramLabel')}>
                        <Input
                          id={`exp-param-label-${i}`}
                          value={p.label}
                          onChange={(e) => update({ label: e.target.value })}
                        />
                      </Field>
                      <Field
                        id={`exp-param-value-${i}`}
                        label={p.label || t('paramValue')}
                        className="flex-1"
                      >
                        <Input
                          id={`exp-param-value-${i}`}
                          value={p.value}
                          onChange={(e) => update({ value: e.target.value })}
                        />
                      </Field>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('removeParameter')}
                        onClick={() =>
                          set(
                            'parameters',
                            d.parameters.filter((_, j) => j !== i),
                          )
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    </div>
                  );
                })}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    set('parameters', [...d.parameters, { code: '', label: '', value: '' }])
                  }
                >
                  <Plus aria-hidden />
                  {t('addParameter')}
                </Button>
              </TabsContent>

              <TabsContent value="preview" className="space-y-3">
                <p className="text-xs text-muted-foreground">{t('previewIntro')}</p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!countryCode || runPreview.isPending}
                  onClick={() => runPreview.mutate()}
                >
                  <Eye aria-hidden />
                  {t('runPreview')}
                </Button>
                {preview && (
                  <div className="space-y-2">
                    <p className="text-xs">
                      <code>{preview.fileName}</code> — {t('rowCount', { count: preview.rowCount })}
                    </p>
                    <IssuesList anomalies={preview.anomalies} warnings={preview.warnings} />
                    <pre
                      aria-label={t('previewContent')}
                      className="max-h-80 overflow-auto rounded-xl border bg-muted/40 p-3 font-mono text-xs"
                    >
                      {preview.content}
                    </pre>
                  </div>
                )}
              </TabsContent>
            </div>
          </Tabs>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {readOnly ? tc('close') : tc('cancel')}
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

/** Anomalies (bloquantes) et avertissements d'un fichier */
export function IssuesList({
  anomalies,
  warnings,
}: {
  anomalies: PayrollExportPreview['anomalies'];
  warnings: PayrollExportPreview['warnings'];
}) {
  const t = useTranslations('payroll.exports');
  if (!anomalies.length && !warnings.length) {
    return <p className="text-xs text-success">{t('noIssues')}</p>;
  }
  const item = (i: PayrollExportPreview['anomalies'][number], k: number) => (
    <li key={k}>
      <strong>{t.has(`issues.${i.rule}`) ? t(`issues.${i.rule}`) : i.rule}</strong>
      {i.employee && ` — ${i.employee.displayName} (${i.employee.employeeNumber})`}
      {i.field && ` — ${i.field}`}
    </li>
  );
  return (
    <div className="space-y-2 text-xs">
      {anomalies.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive/40 p-2">
          <p className="font-medium text-destructive">
            {t('anomalies', { count: anomalies.length })}
          </p>
          <ul className="list-disc ps-5">{anomalies.slice(0, 50).map(item)}</ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-lg border border-warning/40 p-2">
          <p className="font-medium">{t('warnings', { count: warnings.length })}</p>
          <ul className="list-disc ps-5">{warnings.slice(0, 50).map(item)}</ul>
        </div>
      )}
    </div>
  );
}

function RecordsEditor({
  title,
  hint,
  records,
  fixed,
  single,
  onChange,
}: {
  title: string;
  hint: string;
  records: ExportRecord[];
  fixed: boolean;
  single?: boolean;
  onChange: (records: ExportRecord[]) => void;
}) {
  const t = useTranslations('payroll.exports');
  const update = (i: number, record: ExportRecord) =>
    onChange(records.map((r, j) => (j === i ? record : r)));
  return (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {records.map((record, i) => (
        <div key={i} className="space-y-2 rounded-xl border p-3">
          <div className="flex items-end gap-2">
            <Field id={`rec-${title}-${i}`} label={t('recordName')}>
              <Input
                id={`rec-${title}-${i}`}
                maxLength={40}
                value={record.name}
                onChange={(e) => update(i, { ...record, name: e.target.value })}
              />
            </Field>
            {fixed && (
              <span className="pb-2 text-xs text-muted-foreground">
                {t('recordWidth', {
                  width: record.fields.reduce((s, f) => s + (f.width ?? 0), 0),
                })}
              </span>
            )}
            {!single && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('removeRecord')}
                onClick={() => onChange(records.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </div>
          {record.fields.map((field, j) => (
            <FieldEditor
              key={j}
              field={field}
              fixed={fixed}
              index={j}
              onChange={(f) =>
                update(i, { ...record, fields: record.fields.map((x, k) => (k === j ? f : x)) })
              }
              onMove={(delta) => {
                const fields = [...record.fields];
                const target = j + delta;
                if (target < 0 || target >= fields.length) return;
                [fields[j], fields[target]] = [fields[target]!, fields[j]!];
                update(i, { ...record, fields });
              }}
              onRemove={
                record.fields.length > 1
                  ? () => update(i, { ...record, fields: record.fields.filter((_, k) => k !== j) })
                  : undefined
              }
            />
          ))}
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              update(i, {
                ...record,
                fields: [
                  ...record.fields,
                  {
                    label: t('newField'),
                    value: '""',
                    type: 'TEXT',
                    ...(fixed ? { width: 10 } : {}),
                  },
                ],
              })
            }
          >
            <Plus aria-hidden />
            {t('addField')}
          </Button>
        </div>
      ))}
      {!single && records.length < 10 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onChange([
              ...records,
              {
                name: `R${records.length + 1}`,
                fields: [
                  {
                    label: t('newField'),
                    value: '""',
                    type: 'TEXT',
                    ...(fixed ? { width: 10 } : {}),
                  },
                ],
              },
            ])
          }
        >
          <Plus aria-hidden />
          {t('addRecord')}
        </Button>
      )}
    </section>
  );
}

function FieldEditor({
  field,
  fixed,
  index,
  onChange,
  onMove,
  onRemove,
}: {
  field: ExportField;
  fixed: boolean;
  index: number;
  onChange: (field: ExportField) => void;
  onMove: (delta: number) => void;
  onRemove: (() => void) | undefined;
}) {
  const t = useTranslations('payroll.exports');
  const set = <K extends keyof ExportField>(key: K, value: ExportField[K]) => {
    const next = { ...field, [key]: value };
    if (value === undefined || value === false) delete next[key];
    onChange(next);
  };
  const num = (value: string) =>
    value === '' ? undefined : Math.max(0, Math.trunc(Number(value)));
  return (
    <div className="grid gap-2 rounded-lg bg-muted/30 p-2 text-xs sm:grid-cols-12">
      <Input
        aria-label={t('fieldLabel')}
        className="sm:col-span-2"
        value={field.label}
        onChange={(e) => set('label', e.target.value)}
      />
      <Input
        aria-label={t('fieldValue', { label: field.label })}
        className="font-mono text-xs sm:col-span-4"
        value={field.value}
        onChange={(e) => set('value', e.target.value)}
      />
      <Select
        aria-label={t('fieldType')}
        className="sm:col-span-2"
        value={field.type}
        onChange={(e) => set('type', e.target.value as ExportField['type'])}
      >
        {EXPORT_FIELD_TYPES.map((x) => (
          <option key={x} value={x}>
            {t(`fieldTypes.${x}`)}
          </option>
        ))}
      </Select>
      <Input
        aria-label={t('width')}
        placeholder={fixed ? t('widthRequired') : t('width')}
        type="number"
        min={1}
        max={500}
        className="sm:col-span-1"
        value={field.width ?? ''}
        onChange={(e) => set('width', num(e.target.value))}
      />
      <span className="flex items-center justify-end gap-1 sm:col-span-3">
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('moveUp')}
          disabled={index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button size="icon" variant="ghost" aria-label={t('moveDown')} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
        </Button>
        {onRemove && (
          <Button size="icon" variant="ghost" aria-label={t('removeField')} onClick={onRemove}>
            <X aria-hidden />
          </Button>
        )}
      </span>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-12">
        {field.type === 'AMOUNT' && (
          <>
            <label className="flex items-center gap-1">
              {t('decimals')}
              <Input
                type="number"
                min={0}
                max={4}
                className="h-7 w-14"
                value={field.decimals ?? 2}
                onChange={(e) => set('decimals', Math.min(4, num(e.target.value) ?? 2))}
              />
            </label>
            <label className="flex items-center gap-1">
              {t('decimalSeparator')}
              <Select
                className="h-7 w-16"
                value={field.decimalSeparator ?? '.'}
                onChange={(e) => set('decimalSeparator', e.target.value as '.' | ',')}
              >
                <option value=".">.</option>
                <option value=",">,</option>
              </Select>
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={field.impliedDecimals ?? false}
                onChange={(e) => set('impliedDecimals', e.target.checked)}
              />
              {t('impliedDecimals')}
            </label>
          </>
        )}
        {field.type === 'DATE' && (
          <label className="flex items-center gap-1">
            {t('dateFormat')}
            <Select
              className="h-7 w-32"
              value={field.dateFormat ?? 'YYYY-MM-DD'}
              onChange={(e) => set('dateFormat', e.target.value as ExportField['dateFormat'])}
            >
              {EXPORT_DATE_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </label>
        )}
        {field.width !== undefined && (
          <>
            <label className="flex items-center gap-1">
              {t('align')}
              <Select
                className="h-7 w-28"
                value={field.align ?? (field.type === 'TEXT' ? 'LEFT' : 'RIGHT')}
                onChange={(e) => set('align', e.target.value as 'LEFT' | 'RIGHT')}
              >
                <option value="LEFT">{t('left')}</option>
                <option value="RIGHT">{t('right')}</option>
              </Select>
            </label>
            <label className="flex items-center gap-1">
              {t('pad')}
              <Select
                className="h-7 w-28"
                value={field.pad ?? ' '}
                onChange={(e) => set('pad', e.target.value === ' ' ? undefined : '0')}
              >
                <option value=" ">{t('padSpace')}</option>
                <option value="0">{t('padZero')}</option>
              </Select>
            </label>
          </>
        )}
        {field.type === 'TEXT' && (
          <>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={field.uppercase ?? false}
                onChange={(e) => set('uppercase', e.target.checked)}
              />
              {t('uppercase')}
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={field.ascii ?? false}
                onChange={(e) => set('ascii', e.target.checked)}
              />
              {t('ascii')}
            </label>
          </>
        )}
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={field.required ?? false}
            onChange={(e) => set('required', e.target.checked)}
          />
          {t('required')}
        </label>
      </div>
    </div>
  );
}
