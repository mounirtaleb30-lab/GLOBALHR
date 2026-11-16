'use client';

import {
  ANSWERED_BY,
  QUESTION_TYPES,
  REVIEW_SECTION_TYPES,
  type ReviewSection,
  type ReviewTemplate,
  templateIssues,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { trainingApi, trainingKeys } from '@/features/training/api';
import { LabelsFields, emptyLabels, labelsBody } from '@/features/training/shared';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { performanceApi, performanceKeys } from './api';

export function TemplatesPanel() {
  const t = useTranslations('performance');
  const label = useLabel();
  const list = useQuery({ queryKey: performanceKeys.templates, queryFn: performanceApi.templates });
  const [editing, setEditing] = useState<ReviewTemplate | 'new' | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          {t('templates.new')}
        </Button>
      </div>
      {(list.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('templates.empty')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(list.data ?? []).map((tpl) => (
          <Card key={tpl.id}>
            <CardContent className="space-y-2 pt-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{label(tpl.labels)}</p>
                  <p className="text-xs text-muted-foreground">{tpl.code}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(tpl)}>
                  {t('edit')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tpl.sections.map((s) => (
                  <Badge key={s.key} tone="neutral">
                    {label(s.labels)}
                  </Badge>
                ))}
                {tpl.inUse && <Badge tone="warning">{t('templates.inUse')}</Badge>}
                {!tpl.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      {editing && (
        <TemplateDialog
          template={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

type Draft = ReviewSection & { open?: boolean };

const blank = (type: ReviewSection['type'], index: number, title: string): ReviewSection => {
  const base = { key: `${type.toLowerCase()}_${index}`.slice(0, 30), labels: { fr: title } };
  if (type === 'SKILLS') return { ...base, type, skills: [] };
  if (type === 'QUESTIONS')
    return {
      ...base,
      type,
      answeredBy: 'BOTH',
      questions: [{ key: 'q1', type: 'RATING', labels: { fr: '' }, required: true }],
    };
  return { ...base, type } as ReviewSection;
};

function TemplateDialog({
  template,
  onClose,
}: {
  template: ReviewTemplate | null;
  onClose: () => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const skills = useQuery({ queryKey: trainingKeys.skills, queryFn: trainingApi.skills });
  const frozen = !!template?.inUse;
  const [code, setCode] = useState(template?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(template?.labels));
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const [sections, setSections] = useState<Draft[]>(template?.sections ?? []);
  const [adding, setAdding] = useState<ReviewSection['type']>('OBJECTIVES');
  const set = (i: number, next: Draft) => setSections(sections.map((s, j) => (j === i ? next : s)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...sections];
    const [s] = next.splice(i, 1);
    next.splice(i + d, 0, s!);
    setSections(next);
  };
  const clean = sections.map(({ open: _o, ...s }) => s as ReviewSection);
  const issues = [
    ...templateIssues(clean),
    ...clean.flatMap((s) =>
      !s.labels['fr']?.trim()
        ? [t('templates.sectionTitleMissing')]
        : s.type === 'QUESTIONS' &&
            s.questions.some(
              (q) => !q.labels['fr']?.trim() || !/^[a-z][a-z0-9_]{0,39}$/.test(q.key),
            )
          ? [t('templates.questionInvalid')]
          : s.type === 'SKILLS' && (s.skills.length === 0 || s.skills.some((k) => !k.skillId))
            ? [t('templates.skillsMissing')]
            : [],
    ),
  ];
  const save = useMutation({
    mutationFn: () =>
      performanceApi.saveTemplate(
        template?.id ?? null,
        template
          ? { labels: labelsBody(labels), isActive, ...(frozen ? {} : { sections: clean }) }
          : { code, labels: labelsBody(labels), isActive, sections: clean },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: performanceKeys.templates });
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={template ? label(template.labels) : t('templates.new')}
        description={frozen ? t('templates.frozen') : t('templates.intro')}
        closeLabel={tc('close')}
        className="max-w-4xl"
      >
        <div className="space-y-4">
          {!template && (
            <Field id="tpl-code" label={tt('code')}>
              <Input
                id="tpl-code"
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
          )}
          <LabelsFields id="tpl-labels" value={labels} onChange={setLabels} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-primary)]"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {tt('active')}
          </label>
          <fieldset disabled={frozen} className="space-y-3">
            <legend className="text-sm font-medium">{t('templates.sections')}</legend>
            {sections.map((s, i) => (
              <div key={i} className="space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <Badge tone="neutral">{t(`sectionType.${s.type}`)}</Badge>
                  <Field
                    id={`sec-title-${i}`}
                    label={t('templates.sectionTitle')}
                    className="min-w-48 flex-1"
                  >
                    <Input
                      id={`sec-title-${i}`}
                      maxLength={200}
                      value={s.labels['fr'] ?? ''}
                      onChange={(e) =>
                        set(i, { ...s, labels: { ...s.labels, fr: e.target.value } })
                      }
                    />
                  </Field>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('templates.up')}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('templates.down')}
                    disabled={i === sections.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={tt('remove')}
                    onClick={() => setSections(sections.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t(`sectionHint.${s.type}`)}</p>
                {s.type === 'QUESTIONS' && (
                  <div className="space-y-2">
                    <Field
                      id={`sec-by-${i}`}
                      label={t('templates.answeredBy')}
                      className="max-w-xs"
                    >
                      <Select
                        id={`sec-by-${i}`}
                        value={s.answeredBy}
                        onChange={(e) =>
                          set(i, { ...s, answeredBy: e.target.value as typeof s.answeredBy })
                        }
                      >
                        {ANSWERED_BY.map((a) => (
                          <option key={a} value={a}>
                            {t(`answeredBy.${a}`)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {s.questions.map((q, k) => (
                      <div key={k} className="grid gap-2 sm:grid-cols-[8rem_10rem_1fr_auto_auto]">
                        <Input
                          aria-label={tt('fields.key')}
                          value={q.key}
                          onChange={(e) =>
                            set(i, {
                              ...s,
                              questions: s.questions.map((x, n) =>
                                n === k ? { ...x, key: e.target.value } : x,
                              ),
                            })
                          }
                        />
                        <Select
                          aria-label={tt('fields.type')}
                          value={q.type}
                          onChange={(e) =>
                            set(i, {
                              ...s,
                              questions: s.questions.map((x, n) =>
                                n === k
                                  ? {
                                      ...x,
                                      type: e.target.value as typeof x.type,
                                      ...(e.target.value === 'CHOICE'
                                        ? {
                                            choices: [
                                              { value: 'A', labels: { fr: 'A' } },
                                              { value: 'B', labels: { fr: 'B' } },
                                            ],
                                          }
                                        : { choices: undefined }),
                                    }
                                  : x,
                              ),
                            })
                          }
                        >
                          {QUESTION_TYPES.map((x) => (
                            <option key={x} value={x}>
                              {tt(`questionType.${x}`)}
                            </option>
                          ))}
                        </Select>
                        <Input
                          aria-label={tt('fields.question')}
                          value={q.labels['fr'] ?? ''}
                          onChange={(e) =>
                            set(i, {
                              ...s,
                              questions: s.questions.map((x, n) =>
                                n === k ? { ...x, labels: { ...x.labels, fr: e.target.value } } : x,
                              ),
                            })
                          }
                        />
                        <label className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--color-primary)]"
                            checked={q.required}
                            onChange={(e) =>
                              set(i, {
                                ...s,
                                questions: s.questions.map((x, n) =>
                                  n === k ? { ...x, required: e.target.checked } : x,
                                ),
                              })
                            }
                          />
                          {tt('fields.required')}
                        </label>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={tt('remove')}
                          onClick={() =>
                            set(i, { ...s, questions: s.questions.filter((_, n) => n !== k) })
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                        {q.type === 'CHOICE' && (
                          <Input
                            className="sm:col-span-5"
                            aria-label={tt('fields.choices')}
                            value={(q.choices ?? [])
                              .map((c) => `${c.value}=${c.labels['fr'] ?? ''}`)
                              .join('; ')}
                            onChange={(e) =>
                              set(i, {
                                ...s,
                                questions: s.questions.map((x, n) =>
                                  n === k
                                    ? {
                                        ...x,
                                        choices: e.target.value
                                          .split(';')
                                          .map((p) => p.split('='))
                                          .filter(([v]) => v && v.trim())
                                          .map(([v, l]) => ({
                                            value: v!.trim(),
                                            labels: { fr: (l ?? v!).trim() },
                                          })),
                                      }
                                    : x,
                                ),
                              })
                            }
                          />
                        )}
                      </div>
                    ))}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        set(i, {
                          ...s,
                          questions: [
                            ...s.questions,
                            {
                              key: `q${s.questions.length + 1}`,
                              type: 'RATING',
                              labels: { fr: '' },
                              required: true,
                            },
                          ],
                        })
                      }
                    >
                      <Plus aria-hidden />
                      {tt('settings.addQuestion')}
                    </Button>
                  </div>
                )}
                {s.type === 'SKILLS' && (
                  <div className="space-y-2">
                    {s.skills.map((k, n) => (
                      <div key={n} className="flex items-end gap-2">
                        <Select
                          aria-label={tt('catalog.skill')}
                          className="flex-1"
                          value={k.skillId}
                          onChange={(e) =>
                            set(i, {
                              ...s,
                              skills: s.skills.map((x, m) =>
                                m === n ? { ...x, skillId: e.target.value } : x,
                              ),
                            })
                          }
                        >
                          <option value="">{tt('picker.choose')}</option>
                          {(skills.data ?? [])
                            .filter((x) => x.isActive)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {label(x.labels)}
                              </option>
                            ))}
                        </Select>
                        <Select
                          aria-label={t('templates.expectedLevel')}
                          className="w-40"
                          value={k.expectedLevel}
                          onChange={(e) =>
                            set(i, {
                              ...s,
                              skills: s.skills.map((x, m) =>
                                m === n ? { ...x, expectedLevel: Number(e.target.value) } : x,
                              ),
                            })
                          }
                        >
                          {[1, 2, 3, 4].map((l) => (
                            <option key={l} value={l}>
                              {tt(`skills.levels.${l}`)}
                            </option>
                          ))}
                        </Select>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={tt('remove')}
                          onClick={() =>
                            set(i, { ...s, skills: s.skills.filter((_, m) => m !== n) })
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    ))}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        set(i, { ...s, skills: [...s.skills, { skillId: '', expectedLevel: 3 }] })
                      }
                    >
                      <Plus aria-hidden />
                      {tt('catalog.addSkill')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <Field id="tpl-add" label={t('templates.addSection')} className="w-64">
                <Select
                  id="tpl-add"
                  value={adding}
                  onChange={(e) => setAdding(e.target.value as typeof adding)}
                >
                  {REVIEW_SECTION_TYPES.map((x) => (
                    <option key={x} value={x}>
                      {t(`sectionType.${x}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                variant="outline"
                onClick={() =>
                  setSections([
                    ...sections,
                    blank(adding, sections.length + 1, t(`sectionType.${adding}`)),
                  ])
                }
              >
                <Plus aria-hidden />
                {tt('add')}
              </Button>
            </div>
          </fieldset>
          {issues.length > 0 && (
            <ul className="space-y-1 text-sm text-destructive">
              {[...new Set(issues)].map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              issues.length > 0 ||
              !labels.fr.trim() ||
              (!template && !code.trim()) ||
              sections.length === 0 ||
              save.isPending
            }
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
