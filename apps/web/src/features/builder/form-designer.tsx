'use client';

import type { CustomFieldDto, CustomFieldEntity, CustomFormDto, FormLayout } from '@ghr/contracts';
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ExpressionError, compile } from '@ghr/expression-engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { builderApi, builderKeys } from './api';
import { AttributesForm, variableSchema } from './attributes-form';

const LOCALES = ['fr', 'en', 'ar'] as const;
type Section = FormLayout['sections'][number];

/** Identifiant de glisser-déposer unique : position + clé (une clé en double reste manipulable) */
const itemId = (si: number, fi: number, key: string) => `${si}:${fi}:${key}`;
const parseId = (id: string | number) => {
  const [si, fi] = String(id).split(':');
  return { si: Number(si), fi: Number(fi) };
};

function nextSectionKey(layout: FormLayout) {
  const used = new Set(layout.sections.map((s) => s.key));
  let n = layout.sections.length + 1;
  while (used.has(`section_${n}`)) n += 1;
  return `section_${n}`;
}

function SortableField({
  id,
  field,
  fieldKey,
  sectionIndex,
  sections,
  onMove,
  onRemove,
}: {
  id: string;
  field: CustomFieldDto | undefined;
  fieldKey: string;
  sectionIndex: number;
  sections: Section[];
  onMove: (target: number) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('builder.form');
  const tt = useTranslations('builder.fieldTypes');
  const label = useLabel();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 ${isDragging ? 'opacity-60 shadow' : ''}`}
    >
      <button
        type="button"
        className="cursor-grab rounded p-1 text-muted-foreground hover:bg-muted"
        aria-label={t('dragHandle', { field: field ? label(field.labels, fieldKey) : fieldKey })}
        {...attributes}
        {...listeners}
      >
        <GripVertical aria-hidden className="size-4" />
      </button>
      <span className="min-w-0 flex-1 truncate text-sm">
        {field ? (
          label(field.labels, fieldKey)
        ) : (
          <span className="text-destructive">{fieldKey}</span>
        )}
        {field ? (
          <span className="ms-2 text-xs text-muted-foreground">{tt(field.fieldType)}</span>
        ) : (
          <span className="ms-2 text-xs text-destructive">{t('unknownField')}</span>
        )}
        {field?.isRequired && <span className="ms-1 text-xs text-warning">*</span>}
      </span>
      {sections.length > 1 && (
        <Select
          aria-label={t('moveTo')}
          className="h-8 w-auto text-xs"
          value=""
          onChange={(e) => e.target.value !== '' && onMove(Number(e.target.value))}
        >
          <option value="">{t('moveTo')}</option>
          {sections.map((s, i) =>
            i === sectionIndex ? null : (
              <option key={i} value={i}>
                {label(s.labels, s.key)}
              </option>
            ),
          )}
        </Select>
      )}
      <Button variant="ghost" size="sm" aria-label={t('removeField')} onClick={onRemove}>
        <X aria-hidden />
      </Button>
    </li>
  );
}

function SectionCard({
  section,
  index,
  count,
  layout,
  fields,
  onChange,
  onMoveField,
  onMoveSection,
  onRemoveSection,
}: {
  section: Section;
  index: number;
  count: number;
  layout: FormLayout;
  fields: CustomFieldDto[];
  onChange: (section: Section) => void;
  onMoveField: (from: { si: number; fi: number }, to: { si: number; fi: number } | null) => void;
  onMoveSection: (delta: -1 | 1) => void;
  onRemoveSection: () => void;
}) {
  const t = useTranslations('builder');
  const byKey = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const { setNodeRef, isOver } = useDroppable({ id: `section:${index}` });
  const ids = section.fields.map((k, fi) => itemId(index, fi, k));
  const schema = useMemo(() => variableSchema(fields), [fields]);
  const condition = section.visibleWhen ?? '';
  const conditionError = useMemo(() => {
    if (!condition.trim()) return null;
    try {
      compile(condition, schema, { expect: 'boolean' });
      return null;
    } catch (e) {
      return e instanceof ExpressionError
        ? `${t(`expressionErrors.${e.code}`)}${e.subject ? ` (${e.subject})` : ''}`
        : String(e);
    }
  }, [condition, schema, t]);
  const prefix = `sec-${index}`;
  return (
    <Card role="region" aria-label={t('form.sectionN', { n: index + 1 })}>
      <CardHeader>
        <CardTitle className="text-base">{t('form.sectionN', { n: index + 1 })}</CardTitle>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('form.moveSectionUp')}
            disabled={index === 0}
            onClick={() => onMoveSection(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('form.moveSectionDown')}
            disabled={index === count - 1}
            onClick={() => onMoveSection(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('form.removeSection')}
            onClick={onRemoveSection}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field id={`${prefix}-key`} label={t('form.sectionKey')}>
            <Input
              id={`${prefix}-key`}
              dir="ltr"
              className="font-mono"
              maxLength={50}
              value={section.key}
              onChange={(e) =>
                onChange({
                  ...section,
                  key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
                })
              }
            />
          </Field>
          {LOCALES.map((l) => (
            <Field key={l} id={`${prefix}-${l}`} label={t(`fields.label_${l}`)}>
              <Input
                id={`${prefix}-${l}`}
                dir={l === 'ar' ? 'rtl' : 'auto'}
                maxLength={200}
                value={section.labels[l] ?? ''}
                onChange={(e) => {
                  const labels: Record<string, string> = { ...section.labels, [l]: e.target.value };
                  if (l !== 'fr' && !e.target.value) delete labels[l];
                  onChange({ ...section, labels: labels as Section['labels'] });
                }}
              />
            </Field>
          ))}
        </div>
        <Field
          id={`${prefix}-when`}
          label={t('form.visibleWhen')}
          hint={t('form.visibleWhenHint')}
          error={conditionError ?? undefined}
        >
          <Input
            id={`${prefix}-when`}
            dir="ltr"
            className="font-mono"
            maxLength={2000}
            value={condition}
            onChange={(e) => {
              const { visibleWhen: _, ...rest } = section;
              onChange(e.target.value ? { ...rest, visibleWhen: e.target.value } : rest);
            }}
          />
        </Field>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul
            ref={setNodeRef}
            aria-label={t('form.sectionFields')}
            className={`min-h-12 space-y-1.5 rounded-md border border-dashed p-2 ${isOver ? 'border-primary bg-primary/5' : ''}`}
          >
            {section.fields.length === 0 && (
              <li className="px-2 py-1.5 text-xs text-muted-foreground">{t('form.dropHere')}</li>
            )}
            {section.fields.map((key, fi) => (
              <SortableField
                key={ids[fi]}
                id={ids[fi]!}
                field={byKey.get(key)}
                fieldKey={key}
                sectionIndex={index}
                sections={layout.sections}
                onMove={(target) =>
                  onMoveField(
                    { si: index, fi },
                    { si: target, fi: layout.sections[target]!.fields.length },
                  )
                }
                onRemove={() => onMoveField({ si: index, fi }, null)}
              />
            ))}
          </ul>
        </SortableContext>
      </CardContent>
    </Card>
  );
}

function Designer({ form }: { form: CustomFormDto }) {
  const t = useTranslations('builder.form');
  const tb = useTranslations('builder');
  const tv = useTranslations('workflow.enums.version');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [layout, setLayout] = useState<FormLayout>(form.layout);
  const dirty = JSON.stringify(layout) !== JSON.stringify(form.layout);
  const hasDraft = form.versions.some((v) => v.status === 'DRAFT');
  const fields = form.fields;
  const placed = new Set(layout.sections.flatMap((s) => s.fields));
  const unplaced = fields.filter((f) => !placed.has(f.key));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const applied = (f: CustomFormDto) =>
    queryClient.setQueryData(builderKeys.form(form.entityType), f);
  const save = useMutation({
    mutationFn: () => builderApi.saveDraft(form.entityType, layout),
    onSuccess: (f) => {
      applied(f);
      toast.success(t('savedDraft'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const discard = useMutation({
    mutationFn: () => builderApi.discardDraft(form.entityType),
    onSuccess: (f) => {
      applied(f);
      toast.success(t('discarded'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const updateSection = (si: number, section: Section) =>
    setLayout((l) => ({ sections: l.sections.map((s, i) => (i === si ? section : s)) }));

  const moveField = (from: { si: number; fi: number }, to: { si: number; fi: number } | null) =>
    setLayout((l) => {
      const sections = l.sections.map((s) => ({ ...s, fields: [...s.fields] }));
      const [key] = sections[from.si]!.fields.splice(from.fi, 1);
      if (to && key)
        sections[to.si]!.fields.splice(Math.min(to.fi, sections[to.si]!.fields.length), 0, key);
      return { sections };
    });

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = parseId(active.id);
    const overId = String(over.id);
    if (overId.startsWith('section:')) {
      const si = Number(overId.slice('section:'.length));
      if (si !== from.si) moveField(from, { si, fi: layout.sections[si]!.fields.length });
      return;
    }
    const to = parseId(overId);
    if (to.si === from.si) {
      setLayout((l) => ({
        sections: l.sections.map((s, i) =>
          i === from.si ? { ...s, fields: arrayMove(s.fields, from.fi, to.fi) } : s,
        ),
      }));
    } else {
      moveField(from, to);
    }
  };

  const addSection = () =>
    setLayout((l) => ({
      sections: [
        ...l.sections,
        { key: nextSectionKey(l), labels: { fr: t('newSection') }, fields: [] },
      ],
    }));

  const issueText = (issue: CustomFormDto['issues'][number]) =>
    tb(`issues.${issue.code}`, { section: issue.sectionKey ?? '—', detail: issue.detail ?? '' });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="space-y-0.5 text-sm">
          <p className="font-medium">
            {form.publishedVersion
              ? t('publishedVersion', { version: form.publishedVersion })
              : t('notPublished')}
            {hasDraft && ` · ${t('draftPending')}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {dirty ? t('unsaved') : hasDraft ? t('draftSaved') : t('editHint')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {dirty && (
            <Button variant="outline" size="sm" onClick={() => setLayout(form.layout)}>
              {t('reset')}
            </Button>
          )}
          <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {t('saveDraft')}
          </Button>
          {hasDraft && (
            <ConfirmDialog
              title={t('discardTitle')}
              description={t('discardIntro')}
              confirmLabel={t('discard')}
              destructive
              onConfirm={() => discard.mutateAsync()}
              trigger={(open) => (
                <Button variant="outline" size="sm" onClick={open} disabled={discard.isPending}>
                  {t('discard')}
                </Button>
              )}
            />
          )}
          <ConfirmDialog
            title={t('publishTitle')}
            description={t('publishIntro')}
            confirmLabel={t('publish')}
            disabled={!hasDraft || dirty || form.issues.length > 0}
            onConfirm={() =>
              builderApi
                .publish(form.entityType)
                .then((f) => {
                  applied(f);
                  toast.success(t('published'));
                })
                .catch((e: unknown) => {
                  toast.error(errorMessage(e));
                  throw e;
                })
            }
            trigger={(open) => (
              <Button
                size="sm"
                onClick={open}
                disabled={!hasDraft || dirty || form.issues.length > 0}
              >
                {t('publish')}
              </Button>
            )}
          />
        </div>
      </div>

      <section aria-labelledby="form-issues" className="space-y-1">
        <h2 id="form-issues" className="text-sm font-semibold">
          {t('issuesTitle')}
        </h2>
        {dirty && <p className="text-xs text-muted-foreground">{t('issuesStale')}</p>}
        {form.issues.length === 0 ? (
          <p className="text-sm text-success">{t('noIssues')}</p>
        ) : (
          <ul className="list-inside list-disc text-sm text-destructive">
            {form.issues.map((issue, i) => (
              <li key={i}>{issueText(issue)}</li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            {layout.sections.map((section, si) => (
              <SectionCard
                key={si}
                section={section}
                index={si}
                count={layout.sections.length}
                layout={layout}
                fields={fields}
                onChange={(s) => updateSection(si, s)}
                onMoveField={moveField}
                onMoveSection={(delta) =>
                  setLayout((l) => ({ sections: arrayMove(l.sections, si, si + delta) }))
                }
                onRemoveSection={() =>
                  setLayout((l) => ({ sections: l.sections.filter((_, i) => i !== si) }))
                }
              />
            ))}
          </DndContext>
          <Button
            variant="outline"
            size="sm"
            disabled={layout.sections.length >= 20}
            onClick={addSection}
          >
            <Plus aria-hidden />
            {t('addSection')}
          </Button>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('unplacedTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-xs text-muted-foreground">{t('unplacedHint')}</p>
              {unplaced.length === 0 && (
                <p className="text-sm text-muted-foreground">{t('allPlaced')}</p>
              )}
              <ul className="space-y-1.5">
                {unplaced.map((f) => (
                  <li
                    key={f.key}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span>
                      {label(f.labels, f.key)}
                      {f.isRequired && (
                        <Badge tone="warning" className="ms-2">
                          {t('requiredBadge')}
                        </Badge>
                      )}
                    </span>
                    {layout.sections.length > 0 && (
                      <Select
                        aria-label={t('addTo', { field: label(f.labels, f.key) })}
                        className="h-8 w-auto text-xs"
                        value=""
                        onChange={(e) => {
                          if (e.target.value === '') return;
                          const si = Number(e.target.value);
                          setLayout((l) => ({
                            sections: l.sections.map((s, i) =>
                              i === si ? { ...s, fields: [...s.fields, f.key] } : s,
                            ),
                          }));
                        }}
                      >
                        <option value="">{t('addToShort')}</option>
                        {layout.sections.map((s, i) => (
                          <option key={i} value={i}>
                            {label(s.labels, s.key)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          {form.versions.length > 0 && (
            <section className="space-y-1">
              <h2 className="text-sm font-semibold">{t('versions')}</h2>
              <ul className="text-sm text-muted-foreground">
                {form.versions.map((v) => (
                  <li key={v.versionNumber}>
                    {t('versionLine', { version: v.versionNumber })} · {tv(v.status)}
                    {v.publishedAt && ` · ${format.dateTime(v.publishedAt)}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <Card role="region" aria-label={t('preview')} className="h-fit lg:sticky lg:top-20">
          <CardHeader>
            <CardTitle className="text-base">{t('preview')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">{t('previewHint')}</p>
            <AttributesForm
              fields={fields}
              layout={layout}
              values={{}}
              computed={{}}
              editing
              submitLabel={t('previewCheck')}
              onSubmit={() => toast.success(t('previewValid'))}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function FormTab({ entity }: { entity: CustomFieldEntity }) {
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const form = useQuery({
    queryKey: builderKeys.form(entity),
    queryFn: () => builderApi.form(entity),
    staleTime: 0,
  });
  if (form.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (form.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(form.error)}
      </p>
    );
  // Remonté à chaque nouvelle version serveur : l'état local repart de ce qui est enregistré
  return <Designer key={JSON.stringify([form.data.layout, form.data.versions])} form={form.data} />;
}
