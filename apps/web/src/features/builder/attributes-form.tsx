'use client';

import {
  type CustomFieldDto,
  type FormLayout,
  buildAttributesSchema,
  expressionTypeOf,
} from '@ghr/contracts';
import { type VariableSchema, compile, evaluateCondition } from '@ghr/expression-engine';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';

type Values = Record<string, unknown>;
type Choice = { value: string; labels: Record<string, string> };

/** Variables des expressions : champs simples (mêmes règles que le serveur) */
export function variableSchema(fields: readonly CustomFieldDto[]): VariableSchema {
  const schema: Record<string, 'number' | 'string' | 'boolean' | 'date'> = {};
  for (const f of fields) {
    const type = expressionTypeOf(f);
    if (type) schema[f.key] = type;
  }
  return schema;
}

/** Mise en page effective : formulaire publié, sinon une section avec tous les champs */
export function effectiveLayout(
  fields: readonly CustomFieldDto[],
  layout: FormLayout | null,
  title: string,
): FormLayout {
  return (
    layout ?? {
      sections: [{ key: 'main', labels: { fr: title }, fields: fields.map((f) => f.key) }],
    }
  );
}

/** Sections visibles selon les valeurs COURANTES (même moteur que le serveur) */
export function visibleSections(
  layout: FormLayout,
  fields: readonly CustomFieldDto[],
  values: Values,
) {
  const schema = variableSchema(fields);
  return layout.sections.filter((section) => {
    if (!section.visibleWhen?.trim()) return true;
    try {
      return evaluateCondition(
        compile(section.visibleWhen, schema, { expect: 'boolean' }),
        schema,
        values,
      );
    } catch {
      return false; // condition invalide : section masquée (échec fermé)
    }
  });
}

function display(
  field: CustomFieldDto,
  value: unknown,
  locale: string,
  format: ReturnType<typeof useFormatDate>,
  none: string,
  yes: string,
  no: string,
) {
  if (value === null || value === undefined || (Array.isArray(value) && value.length === 0))
    return none;
  const choices = (field.options['choices'] as Choice[] | undefined) ?? [];
  const choiceLabel = (v: string) => {
    const c = choices.find((x) => x.value === v);
    return c ? (c.labels[locale] ?? c.labels['fr'] ?? v) : v;
  };
  switch (field.fieldType) {
    case 'BOOLEAN':
      return value ? yes : no;
    case 'DATE':
      return format.date(String(value));
    case 'SELECT':
      return choiceLabel(String(value));
    case 'MULTI_SELECT':
      return (value as string[]).map(choiceLabel).join(', ');
    default:
      return String(value);
  }
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: CustomFieldDto;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('builder.form');
  const id = `cf-${field.key}`;
  const choices = (field.options['choices'] as Choice[] | undefined) ?? [];
  const label = (c: Choice) => c.labels[locale] ?? c.labels['fr'] ?? c.value;
  switch (field.fieldType) {
    case 'TEXT':
      return (
        <Input
          id={id}
          maxLength={Number(field.options['maxLength'] ?? 200)}
          value={(value as string | null) ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'NUMBER': {
      const decimals = Number(field.options['decimals'] ?? 0);
      return (
        <Input
          id={id}
          type="number"
          step={decimals ? 1 / 10 ** decimals : 1}
          min={(field.options['min'] as number | null) ?? undefined}
          max={(field.options['max'] as number | null) ?? undefined}
          value={value === null || value === undefined ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    }
    case 'DATE':
      return (
        <Input
          id={id}
          type="date"
          value={(value as string | null) ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'BOOLEAN':
      return (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case 'SELECT':
      return (
        <Select
          id={id}
          value={(value as string | null) ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">{t('choose')}</option>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {label(c)}
            </option>
          ))}
        </Select>
      );
    case 'MULTI_SELECT': {
      const selected = (value as string[] | null) ?? [];
      return (
        <div className="flex flex-wrap gap-3">
          {choices.map((c) => (
            <label key={c.value} className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={selected.includes(c.value)}
                onChange={() =>
                  onChange(
                    selected.includes(c.value)
                      ? selected.filter((v) => v !== c.value)
                      : [...selected, c.value],
                  )
                }
              />
              {label(c)}
            </label>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

/**
 * Champs personnalisés d'une fiche : consultation, ou saisie (sections conditionnelles
 * évaluées en direct ; validation par le schéma partagé avec le serveur).
 */
export function AttributesForm({
  fields,
  layout,
  values,
  computed,
  editing,
  onSubmit,
  onCancel,
  pending,
  submitLabel,
}: {
  fields: CustomFieldDto[];
  layout: FormLayout;
  values: Values;
  computed: Values;
  editing: boolean;
  onSubmit?: (values: Values) => void;
  onCancel?: () => void;
  pending?: boolean;
  submitLabel?: string;
}) {
  const t = useTranslations('builder.form');
  const tc = useTranslations('common');
  const locale = useLocale();
  const format = useFormatDate();
  const [draft, setDraft] = useState<Values>(values);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const byKey = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const current = editing ? draft : values;
  const sections = visibleSections(layout, fields, current);
  const label = (f: CustomFieldDto) => f.labels[locale] ?? f.labels['fr'] ?? f.key;

  const submit = () => {
    // Champs des sections masquées : effacés (ils ne s'appliquent pas dans ce contexte) ;
    // champs absents de la mise en page : valeur enregistrée conservée
    const shown = new Set(sections.flatMap((s) => s.fields));
    const placed = new Set(layout.sections.flatMap((s) => s.fields));
    const payload = Object.fromEntries(
      fields
        .filter((f) => f.fieldType !== 'COMPUTED')
        .map((f) => [
          f.key,
          shown.has(f.key) || !placed.has(f.key) ? (draft[f.key] ?? null) : null,
        ]),
    );
    const parsed = buildAttributesSchema(fields).safeParse(payload);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (shown.has(key))
          next[key] =
            issue.code === 'invalid_type'
              ? t('required')
              : issue.code === 'too_big' || issue.code === 'too_small'
                ? t('outOfRange')
                : t('invalid');
        else next[''] = t('hiddenInvalid');
      }
      setErrors(next);
      return;
    }
    setErrors({});
    onSubmit?.(payload);
  };

  return (
    <div className="space-y-5">
      {sections.map((section) => (
        <fieldset key={section.key} className="space-y-3">
          <legend className="text-sm font-semibold">
            {section.labels[locale] ?? section.labels['fr']}
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {section.fields.map((key) => {
              const field = byKey.get(key);
              if (!field) return null;
              if (field.fieldType === 'COMPUTED' || !editing) {
                const value = field.fieldType === 'COMPUTED' ? computed[key] : current[key];
                return (
                  <div key={key} className="space-y-0.5">
                    <p className="text-xs text-muted-foreground">
                      {label(field)}
                      {field.fieldType === 'COMPUTED' && ` · ${t('computed')}`}
                    </p>
                    <p className="text-sm text-foreground">
                      {display(field, value, locale, format, tc('none'), t('yes'), t('no'))}
                    </p>
                  </div>
                );
              }
              return (
                <Field
                  key={key}
                  id={`cf-${key}`}
                  label={`${label(field)}${field.isRequired ? ' *' : ''}`}
                  error={errors[key]}
                >
                  <FieldInput
                    field={field}
                    value={draft[key]}
                    onChange={(v) => setDraft({ ...draft, [key]: v })}
                  />
                </Field>
              );
            })}
          </div>
        </fieldset>
      ))}
      {errors[''] && (
        <p role="alert" className="text-sm text-destructive">
          {errors['']}
        </p>
      )}
      {editing && (
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={submit}>
            {submitLabel ?? tc('save')}
          </Button>
          {onCancel && (
            <Button size="sm" variant="outline" onClick={onCancel}>
              {tc('cancel')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
