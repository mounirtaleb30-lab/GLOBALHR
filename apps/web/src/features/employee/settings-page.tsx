'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { LabelsFields, cleanLabels, toLabelsDraft } from '@/features/organization/org-ui';
import { PageHeader, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { employeeApi, employeeKeys } from './api';

const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/;

interface Item {
  id: string;
  code: string;
  labels: Record<string, string>;
  isActive: boolean;
  isFixedTerm?: boolean;
  countryCode?: string | null;
  defaultConfidentiality?: 'C1' | 'C2' | 'C3';
  requiresExpiry?: boolean;
}

interface Draft {
  id?: string;
  code: string;
  labels: ReturnType<typeof toLabelsDraft>;
  /** Type de contrat : à durée déterminée ; type de document : expiration obligatoire */
  flag: boolean;
  /** Motif de départ : pays (vide : tous pays) */
  country: string;
  /** Type de document : confidentialité par défaut */
  level: 'C1' | 'C2' | 'C3';
}

type Kind = 'contractTypes' | 'terminationReasons' | 'documentTypes';

/** Accès API de chaque référentiel */
const REFERENCES = {
  contractTypes: {
    key: employeeKeys.contractTypes,
    list: employeeApi.contractTypes,
    update: employeeApi.updateContractType,
    create: (d: Draft, base: object) =>
      employeeApi.createContractType({ ...base, isFixedTerm: d.flag }),
    editable: () => ({}),
  },
  terminationReasons: {
    key: employeeKeys.terminationReasons,
    list: employeeApi.terminationReasons,
    update: employeeApi.updateTerminationReason,
    create: (d: Draft, base: object) =>
      employeeApi.createTerminationReason({
        ...base,
        countryCode: d.country.trim() ? d.country.trim().toUpperCase() : null,
      }),
    editable: () => ({}),
  },
  documentTypes: {
    key: employeeKeys.documentTypes,
    list: employeeApi.documentTypes,
    update: employeeApi.updateDocumentType,
    create: (d: Draft, base: object) =>
      employeeApi.createDocumentType({
        ...base,
        defaultConfidentiality: d.level,
        requiresExpiry: d.flag,
      }),
    editable: (d: Draft) => ({ defaultConfidentiality: d.level, requiresExpiry: d.flag }),
  },
} satisfies Record<Kind, unknown>;

/**
 * Référentiel du dossier (types de contrat, motifs de départ, types de document) : code
 * immuable, libellés FR/EN/AR, désactivation plutôt que suppression (les dossiers existants y
 * font référence).
 */
function ReferenceCard({ kind }: { kind: Kind }) {
  const t = useTranslations(`employeeSettings.${kind}`);
  const ts = useTranslations('employeeSettings');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const manage = can('employee.settings:manage');
  const tf = useTranslations('employees.files');
  const ref = REFERENCES[kind];
  const contract = kind === 'contractTypes';
  const documents = kind === 'documentTypes';
  const list = useQuery<Item[]>({ queryKey: ref.key, queryFn: ref.list, staleTime: 0 });
  const [editing, setEditing] = useState<Draft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ref.key });
  const update = (id: string, body: Record<string, unknown>): Promise<Item> => ref.update(id, body);
  const save = useMutation({
    mutationFn: (d: Draft): Promise<Item> =>
      d.id
        ? update(d.id, { labels: cleanLabels(d.labels), ...ref.editable(d) })
        : ref.create(d, { code: d.code.trim(), labels: cleanLabels(d.labels) }),
    onSuccess: (_, d) => {
      toast.success(d.id ? ts('updated') : ts('created'));
      setEditing(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {manage && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setInvalid(false);
              setEditing({
                code: '',
                labels: toLabelsDraft(),
                flag: false,
                country: '',
                level: 'C1',
              });
            }}
          >
            <Plus aria-hidden />
            {t('create')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('intro')}</p>
        {list.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="text-sm">{t('empty')}</p>}
        <ul className="divide-y">
          {list.data?.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                {label(item.labels, item.code)}
                <code dir="ltr" className="text-xs text-muted-foreground">
                  {item.code}
                </code>
                {item.isFixedTerm && <Badge>{t('fixedTerm')}</Badge>}
                {item.countryCode && <Badge>{item.countryCode}</Badge>}
                {item.defaultConfidentiality && <Badge>{item.defaultConfidentiality}</Badge>}
                {item.requiresExpiry && <Badge>{t('expiryRequired')}</Badge>}
                {!item.isActive && <Badge tone="warning">{ts('inactive')}</Badge>}
              </p>
              {manage && (
                <span className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setInvalid(false);
                      setEditing({
                        id: item.id,
                        code: item.code,
                        labels: toLabelsDraft(item.labels),
                        flag: Boolean(item.isFixedTerm ?? item.requiresExpiry),
                        country: item.countryCode ?? '',
                        level: item.defaultConfidentiality ?? 'C1',
                      });
                    }}
                  >
                    {tc('edit')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      update(item.id, { isActive: !item.isActive })
                        .then(() => void refresh())
                        .catch((e: unknown) => toast.error(errorMessage(e)))
                    }
                  >
                    {item.isActive ? ts('deactivate') : ts('activate')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent
            title={editing.id ? t('editTitle') : t('createTitle')}
            closeLabel={tc('close')}
          >
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const ok =
                  Boolean(cleanLabels(editing.labels).fr) &&
                  CODE.test(editing.code.trim()) &&
                  (!editing.country.trim() || /^[A-Za-z]{2}$/.test(editing.country.trim()));
                setInvalid(!ok);
                if (ok) save.mutate(editing);
              }}
            >
              <Field id={`${kind}-code`} label={ts('code')} hint={ts('codeHint')}>
                <Input
                  id={`${kind}-code`}
                  dir="ltr"
                  className="font-mono"
                  disabled={Boolean(editing.id)}
                  maxLength={30}
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                />
              </Field>
              <LabelsFields
                id={`${kind}-label`}
                value={editing.labels}
                onChange={(labels) => setEditing({ ...editing, labels })}
              />
              {documents ? (
                <>
                  <Field
                    id={`${kind}-level`}
                    label={t('defaultConfidentiality')}
                    hint={t('defaultConfidentialityHint')}
                  >
                    <Select
                      id={`${kind}-level`}
                      value={editing.level}
                      onChange={(e) =>
                        setEditing({ ...editing, level: e.target.value as Draft['level'] })
                      }
                    >
                      {(['C1', 'C2', 'C3'] as const).map((l) => (
                        <option key={l} value={l}>
                          {tf(`levels.${l}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editing.flag}
                      onChange={(e) => setEditing({ ...editing, flag: e.target.checked })}
                    />
                    {t('expiryRequiredLabel')}
                  </label>
                </>
              ) : contract ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={Boolean(editing.id)}
                    checked={editing.flag}
                    onChange={(e) => setEditing({ ...editing, flag: e.target.checked })}
                  />
                  {t('fixedTermLabel')}
                </label>
              ) : (
                <Field id={`${kind}-country`} label={t('country')} hint={t('countryHint')}>
                  <Input
                    id={`${kind}-country`}
                    dir="ltr"
                    maxLength={2}
                    disabled={Boolean(editing.id)}
                    value={editing.country}
                    onChange={(e) => setEditing({ ...editing, country: e.target.value })}
                  />
                </Field>
              )}
              {invalid && (
                <p role="alert" className="text-sm text-destructive">
                  {tc('invalidValue')}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  {tc('cancel')}
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  {editing.id ? tc('save') : tc('create')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

export function EmployeeSettingsPage() {
  const t = useTranslations('employeeSettings');
  const te = useTranslations('employees');
  return (
    <div className="space-y-6">
      <Link
        href="/app/employees"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {te('title')}
      </Link>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <ReferenceCard kind="contractTypes" />
      <ReferenceCard kind="terminationReasons" />
      <ReferenceCard kind="documentTypes" />
    </div>
  );
}
