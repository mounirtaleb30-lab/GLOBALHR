'use client';

import {
  AVAILABLE_SENSITIVITIES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldEntity,
  type CustomFieldDto,
  type CustomFieldType,
  createCustomFieldSchema,
  expressionTypeOf,
  updateCustomFieldSchema,
} from '@ghr/contracts';
import { ExpressionError, type VariableSchema, compile } from '@ghr/expression-engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { builderApi, builderKeys } from './api';

const LOCALES = ['fr', 'en', 'ar'] as const;
type Locale = (typeof LOCALES)[number];
type Labels = Record<Locale, string>;
type ChoiceDraft = { value: string } & Labels;

interface Draft {
  key: string;
  labels: Labels;
  fieldType: CustomFieldType;
  sensitivity: 'C0' | 'C1';
  isRequired: boolean;
  maxLength: string;
  min: string;
  max: string;
  decimals: string;
  choices: ChoiceDraft[];
  expression: string;
  resultType: 'number' | 'string' | 'boolean' | 'date';
}

const emptyLabels = (): Labels => ({ fr: '', en: '', ar: '' });

function toDraft(field?: CustomFieldDto): Draft {
  const o = field?.options ?? {};
  const choices =
    (o['choices'] as { value: string; labels: Record<string, string> }[] | undefined) ?? [];
  return {
    key: field?.key ?? '',
    labels: { ...emptyLabels(), ...(field?.labels ?? {}) } as Labels,
    fieldType: field?.fieldType ?? 'TEXT',
    sensitivity: field?.sensitivity === 'C0' ? 'C0' : 'C1',
    isRequired: field?.isRequired ?? false,
    maxLength: String(o['maxLength'] ?? 200),
    min: o['min'] === null || o['min'] === undefined ? '' : String(o['min']),
    max: o['max'] === null || o['max'] === undefined ? '' : String(o['max']),
    decimals: String(o['decimals'] ?? 0),
    choices: choices.map((c) => ({ value: c.value, ...emptyLabels(), ...c.labels }) as ChoiceDraft),
    expression: String(o['expression'] ?? ''),
    resultType: (o['resultType'] as Draft['resultType'] | undefined) ?? 'number',
  };
}

/** Libellés saisis : les langues laissées vides ne sont pas envoyées (repli sur le français) */
const cleanLabels = (labels: Labels) =>
  Object.fromEntries(
    Object.entries(labels)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  ) as {
    fr: string;
  };

const num = (v: string) => (v.trim() === '' ? null : Number(v));

function optionsOf(d: Draft) {
  switch (d.fieldType) {
    case 'TEXT':
      return { type: 'TEXT' as const, maxLength: Number(d.maxLength) };
    case 'NUMBER':
      return {
        type: 'NUMBER' as const,
        min: num(d.min),
        max: num(d.max),
        decimals: Number(d.decimals),
      };
    case 'SELECT':
    case 'MULTI_SELECT':
      return {
        type: d.fieldType,
        choices: d.choices.map((c) => ({ value: c.value.trim(), labels: cleanLabels(c) })),
      };
    case 'COMPUTED':
      return { type: 'COMPUTED' as const, expression: d.expression, resultType: d.resultType };
    default:
      return { type: d.fieldType };
  }
}

/** Variables utilisables par un calcul : champs simples actifs (hors champ édité) */
function variablesFor(fields: readonly CustomFieldDto[], exceptKey?: string): VariableSchema {
  const schema: Record<string, 'number' | 'string' | 'boolean' | 'date'> = {};
  for (const f of fields) {
    if (!f.isActive || f.key === exceptKey) continue;
    const type = expressionTypeOf(f);
    if (type) schema[f.key] = type;
  }
  return schema;
}

function LabelsInputs({
  idPrefix,
  labels,
  onChange,
  error,
}: {
  idPrefix: string;
  labels: Labels;
  onChange: (labels: Labels) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('builder.fields');
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {LOCALES.map((l) => (
        <Field
          key={l}
          id={`${idPrefix}-${l}`}
          label={t(`label_${l}`)}
          error={l === 'fr' ? error : undefined}
        >
          <Input
            id={`${idPrefix}-${l}`}
            dir={l === 'ar' ? 'rtl' : 'auto'}
            maxLength={200}
            value={labels[l]}
            onChange={(e) => onChange({ ...labels, [l]: e.target.value })}
          />
        </Field>
      ))}
    </div>
  );
}

function ChoicesEditor({
  choices,
  onChange,
}: {
  choices: ChoiceDraft[];
  onChange: (c: ChoiceDraft[]) => void;
}) {
  const t = useTranslations('builder.fields');
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t('choices')}</legend>
      <p className="text-xs text-muted-foreground">{t('choicesHint')}</p>
      {choices.map((c, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] items-end gap-2">
          <Input
            aria-label={t('choiceAria', { n: i + 1, part: t('choiceValue') })}
            placeholder={t('choiceValue')}
            dir="ltr"
            value={c.value}
            onChange={(e) =>
              onChange(
                choices.map((x, j) =>
                  j === i ? { ...x, value: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') } : x,
                ),
              )
            }
          />
          {LOCALES.map((l) => (
            <Input
              key={l}
              aria-label={t('choiceAria', { n: i + 1, part: t(`label_${l}`) })}
              placeholder={t(`label_${l}`)}
              dir={l === 'ar' ? 'rtl' : 'auto'}
              value={c[l]}
              onChange={(e) =>
                onChange(choices.map((x, j) => (j === i ? { ...x, [l]: e.target.value } : x)))
              }
            />
          ))}
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('removeChoice')}
            onClick={() => onChange(choices.filter((_, j) => j !== i))}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        disabled={choices.length >= 100}
        onClick={() => onChange([...choices, { value: '', ...emptyLabels() }])}
      >
        <Plus aria-hidden />
        {t('addChoice')}
      </Button>
    </fieldset>
  );
}

function ExpressionInput({
  value,
  onChange,
  schema,
  expect,
}: {
  value: string;
  onChange: (v: string) => void;
  schema: VariableSchema;
  expect: 'number' | 'string' | 'boolean' | 'date';
}) {
  const t = useTranslations('builder');
  const error = useMemo(() => {
    if (!value.trim()) return null;
    try {
      compile(value, schema, { expect });
      return null;
    } catch (e) {
      return e instanceof ExpressionError
        ? `${t(`expressionErrors.${e.code}`)}${e.subject ? ` (${e.subject})` : ''}`
        : String(e);
    }
  }, [value, schema, expect, t]);
  const variables = Object.keys(schema);
  return (
    <div className="space-y-2">
      <Field
        id="cf-expression"
        label={t('fields.expression')}
        hint={t('fields.expressionHint')}
        error={error ?? undefined}
      >
        <Textarea
          id="cf-expression"
          dir="ltr"
          className="font-mono"
          maxLength={2000}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {!error && value.trim() && (
        <p className="text-xs text-success">{t('fields.expressionValid')}</p>
      )}
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {variables.length ? t('fields.variables') : t('fields.noVariables')}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {variables.map((v) => (
            <button
              key={v}
              type="button"
              className="rounded border px-1.5 py-0.5 font-mono text-xs hover:bg-muted"
              onClick={() => onChange(`${value}${value && !value.endsWith(' ') ? ' ' : ''}${v}`)}
            >
              {v}
              <span className="ms-1 text-muted-foreground">{t(`types.${schema[v]}`)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function FieldDialog({
  entity,
  field,
  fields,
  open,
  onClose,
}: {
  entity: CustomFieldEntity;
  field: CustomFieldDto | null;
  fields: CustomFieldDto[];
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('builder.fields');
  const tt = useTranslations('builder.fieldTypes');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => toDraft(field ?? undefined));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const schema = useMemo(() => variablesFor(fields, field?.key), [fields, field?.key]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      field
        ? builderApi.updateField(field.id, body)
        : builderApi.createField(body as Parameters<typeof builderApi.createField>[0]),
    onSuccess: () => {
      toast.success(field ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'builder'] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const submit = () => {
    const common = {
      labels: cleanLabels(draft.labels),
      options: optionsOf(draft),
      sensitivity: draft.sensitivity,
      isRequired: draft.fieldType === 'COMPUTED' ? false : draft.isRequired,
    };
    const body = field ? common : { entityType: entity, key: draft.key, ...common };
    const parsed = (field ? updateCustomFieldSchema : createCustomFieldSchema).safeParse(body);
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues.map((i) => [
            String(i.path[0] ?? ''),
            i.path[0] === 'options' ? t('invalidOptions') : tc('invalidValue'),
          ]),
        ),
      );
      return;
    }
    setErrors({});
    save.mutate(body);
  };

  const type = draft.fieldType;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={field ? t('editTitle') : t('createTitle')}
        description={field ? t('editIntro') : t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cf-key" label={t('key')} hint={t('keyHint')} error={errors['key']}>
              <Input
                id="cf-key"
                dir="ltr"
                className="font-mono"
                disabled={Boolean(field)}
                maxLength={50}
                value={draft.key}
                onChange={(e) =>
                  set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })
                }
              />
            </Field>
            <Field id="cf-type" label={t('type')} hint={field ? t('typeImmutable') : undefined}>
              <Select
                id="cf-type"
                disabled={Boolean(field)}
                value={type}
                onChange={(e) => set({ fieldType: e.target.value as CustomFieldType })}
              >
                {CUSTOM_FIELD_TYPES.map((ft) => (
                  <option key={ft} value={ft}>
                    {tt(ft)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <LabelsInputs
            idPrefix="cf-label"
            labels={draft.labels}
            onChange={(labels) => set({ labels })}
            error={errors['labels']}
          />

          {type === 'TEXT' && (
            <Field id="cf-maxlength" label={t('maxLength')}>
              <Input
                id="cf-maxlength"
                type="number"
                min={1}
                max={2000}
                value={draft.maxLength}
                onChange={(e) => set({ maxLength: e.target.value })}
              />
            </Field>
          )}
          {type === 'NUMBER' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id="cf-min" label={t('min')}>
                <Input
                  id="cf-min"
                  type="number"
                  value={draft.min}
                  onChange={(e) => set({ min: e.target.value })}
                />
              </Field>
              <Field id="cf-max" label={t('max')}>
                <Input
                  id="cf-max"
                  type="number"
                  value={draft.max}
                  onChange={(e) => set({ max: e.target.value })}
                />
              </Field>
              <Field id="cf-decimals" label={t('decimals')}>
                <Input
                  id="cf-decimals"
                  type="number"
                  min={0}
                  max={6}
                  value={draft.decimals}
                  onChange={(e) => set({ decimals: e.target.value })}
                />
              </Field>
            </div>
          )}
          {(type === 'SELECT' || type === 'MULTI_SELECT') && (
            <ChoicesEditor choices={draft.choices} onChange={(choices) => set({ choices })} />
          )}
          {type === 'COMPUTED' && (
            <>
              <Field id="cf-result" label={t('resultType')}>
                <Select
                  id="cf-result"
                  value={draft.resultType}
                  onChange={(e) => set({ resultType: e.target.value as Draft['resultType'] })}
                >
                  {(['number', 'string', 'boolean', 'date'] as const).map((r) => (
                    <option key={r} value={r}>
                      {t(`result_${r}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <ExpressionInput
                value={draft.expression}
                onChange={(expression) => set({ expression })}
                schema={schema}
                expect={draft.resultType}
              />
            </>
          )}
          {errors['options'] && (
            <p role="alert" className="text-sm text-destructive">
              {errors['options']}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cf-sensitivity" label={t('sensitivity')} hint={t('sensitivityHint')}>
              <Select
                id="cf-sensitivity"
                value={draft.sensitivity}
                onChange={(e) => set({ sensitivity: e.target.value as Draft['sensitivity'] })}
              >
                {/* C2 : seulement sur le dossier collaborateur (permission « données confidentielles ») */}
                {AVAILABLE_SENSITIVITIES.filter((s) => s !== 'C2' || entity === 'EMPLOYEE').map(
                  (s) => (
                    <option key={s} value={s}>
                      {t(`sensitivity_${s}`)}
                    </option>
                  ),
                )}
              </Select>
            </Field>
            {type !== 'COMPUTED' && (
              <label className="flex items-center gap-2 self-center text-sm">
                <input
                  type="checkbox"
                  checked={draft.isRequired}
                  onChange={(e) => set({ isRequired: e.target.checked })}
                />
                {t('required')}
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {field ? tc('save') : tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FieldsTab({ entity }: { entity: CustomFieldEntity }) {
  const t = useTranslations('builder.fields');
  const tt = useTranslations('builder.fieldTypes');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CustomFieldDto | 'new' | null>(null);
  const list = useQuery({
    queryKey: builderKeys.fields(entity),
    queryFn: () => builderApi.fields(entity),
    staleTime: 0,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      builderApi.updateField(id, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['tenant', 'builder'] }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (list.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (list.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(list.error)}
      </p>
    );
  const fields = list.data;
  const active = fields.filter((f) => f.isActive);
  const archived = fields.filter((f) => !f.isActive);

  /** Réordonne en réécrivant des positions espacées (les positions existantes peuvent être égales) */
  const move = async (index: number, delta: -1 | 1) => {
    const order = [...active];
    const [item] = order.splice(index, 1);
    order.splice(index + delta, 0, item!);
    const changes = order
      .map((f, i) => ({ f, position: i * 10 }))
      .filter(({ f, position }) => f.position !== position);
    for (const { f, position } of changes)
      await patch.mutateAsync({ id: f.id, body: { position } });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t('intro', { count: active.length, max: 100 })}
        </p>
        <Button onClick={() => setEditing('new')} disabled={fields.length >= 100}>
          <Plus aria-hidden />
          {t('create')}
        </Button>
      </div>
      {active.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="divide-y rounded-lg border bg-card" aria-label={t('activeList')}>
        {active.map((f, i) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {label(f.labels, f.key)}
                <Badge>{tt(f.fieldType)}</Badge>
                {f.isRequired && <Badge tone="warning">{t('required')}</Badge>}
                <Badge>{f.sensitivity}</Badge>
              </p>
              <p dir="ltr" className="truncate font-mono text-xs text-muted-foreground">
                {f.key}
                {f.fieldType === 'COMPUTED' && ` = ${String(f.options['expression'] ?? '')}`}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('moveUp')}
                disabled={i === 0 || patch.isPending}
                onClick={() => void move(i, -1)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('moveDown')}
                disabled={i === active.length - 1 || patch.isPending}
                onClick={() => void move(i, 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
              <Button variant="outline" size="sm" onClick={() => setEditing(f)}>
                <Pencil aria-hidden />
                {tc('edit')}
              </Button>
              <ConfirmDialog
                title={t('archiveTitle')}
                description={t('archiveIntro')}
                confirmLabel={t('archive')}
                destructive
                onConfirm={() =>
                  patch
                    .mutateAsync({ id: f.id, body: { isActive: false } })
                    .then(() => toast.success(t('archived')))
                }
                trigger={(open) => (
                  <Button variant="outline" size="sm" onClick={open}>
                    {t('archive')}
                  </Button>
                )}
              />
            </div>
          </li>
        ))}
      </ul>
      {archived.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('archivedTitle')}</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {archived.map((f) => (
              <li
                key={f.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <p className="text-sm text-muted-foreground">
                  {label(f.labels, f.key)} · <span className="font-mono">{f.key}</span> ·{' '}
                  {tt(f.fieldType)}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={patch.isPending}
                  onClick={() =>
                    patch.mutate(
                      { id: f.id, body: { isActive: true } },
                      { onSuccess: () => toast.success(t('restored')) },
                    )
                  }
                >
                  {t('restore')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {editing && (
        <FieldDialog
          entity={entity}
          key={editing === 'new' ? 'new' : editing.id}
          open
          field={editing === 'new' ? null : editing}
          fields={fields}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
