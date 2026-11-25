'use client';

import {
  ANSWERED_BY,
  QUESTION_TYPES,
  REVIEW_SECTION_TYPES,
  type ReviewSection,
  type ReviewTemplate,
  autoKey,
  templateIssues,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Copy, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { trainingApi, trainingKeys } from '@/features/training/api';
import { LabelsFields, emptyLabels, labelsBody } from '@/features/training/shared';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { performanceApi, performanceKeys } from './api';

type Section = ReviewSection;
type QuestionsSection = Extract<Section, { type: 'QUESTIONS' }>;
type Question = QuestionsSection['questions'][number];
type Choice = NonNullable<Question['choices']>[number];
type Step = 'info' | 'sections' | 'preview';
const STEPS: Step[] = ['info', 'sections', 'preview'];

/** Grille ouverte dans l'assistant : nouvelle, existante, ou copie d'une existante */
type Opened = { template: ReviewTemplate | null; copyOf?: ReviewTemplate };

export function TemplatesPanel() {
  const t = useTranslations('performance');
  const label = useLabel();
  const list = useQuery({ queryKey: performanceKeys.templates, queryFn: performanceApi.templates });
  const [opened, setOpened] = useState<Opened | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setOpened({ template: null })}>
          <Plus aria-hidden />
          {t('templates.new')}
        </Button>
      </div>
      {(list.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('templates.empty')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(list.data ?? []).map((tpl) => (
          <Card key={tpl.id} role="article" aria-label={label(tpl.labels)}>
            <CardContent className="space-y-2 pt-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{label(tpl.labels)}</p>
                  <p className="text-xs text-muted-foreground">{tpl.code}</p>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('templates.duplicateOf', { name: label(tpl.labels) })}
                    onClick={() => setOpened({ template: null, copyOf: tpl })}
                  >
                    <Copy aria-hidden />
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setOpened({ template: tpl })}>
                    {t('edit')}
                  </Button>
                </div>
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
      {opened && (
        <TemplateWizard
          template={opened.template}
          copyOf={opened.copyOf}
          existingCodes={(list.data ?? []).map((x) => x.code)}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

/** Nouvelle section : clé vide (générée à l'enregistrement à partir du titre) */
const blank = (type: Section['type'], title: string): Section => {
  const base = { key: '', labels: { fr: title } };
  if (type === 'SKILLS') return { ...base, type, skills: [] };
  if (type === 'QUESTIONS') {
    return {
      ...base,
      type,
      answeredBy: 'BOTH',
      questions: [{ key: '', type: 'RATING', labels: { fr: '' }, required: true }],
    };
  }
  return { ...base, type } as Section;
};

/**
 * Clés techniques (sections, questions, choix) : celles déjà enregistrées sont conservées
 * (réponses existantes), les nouvelles sont générées à partir des libellés (ADR-079).
 */
function withKeys(sections: Section[]): Section[] {
  const sectionKeys = sections.map((s) => s.key).filter(Boolean);
  return sections.map((s) => {
    const key =
      s.key ||
      autoKey(s.labels['fr'] ?? '', sectionKeys, {
        max: 30,
        fallback: s.type.toLowerCase(),
      });
    if (!s.key) sectionKeys.push(key);
    if (s.type !== 'QUESTIONS') return { ...s, key };
    const questionKeys = s.questions.map((q) => q.key).filter(Boolean);
    return {
      ...s,
      key,
      questions: s.questions.map((q) => {
        const qKey =
          q.key || autoKey(q.labels['fr'] ?? '', questionKeys, { max: 40, fallback: 'q' });
        if (!q.key) questionKeys.push(qKey);
        if (q.type !== 'CHOICE') {
          const { choices: _c, ...rest } = q;
          return { ...rest, key: qKey };
        }
        const values = (q.choices ?? []).map((c) => c.value).filter(Boolean);
        return {
          ...q,
          key: qKey,
          choices: (q.choices ?? []).map((c) => {
            const value =
              c.value || autoKey(c.labels['fr'] ?? '', values, { max: 40, fallback: 'choix' });
            if (!c.value) values.push(value);
            return { ...c, value };
          }),
        };
      }),
    };
  });
}

function TemplateWizard({
  template,
  copyOf,
  existingCodes,
  onClose,
}: {
  template: ReviewTemplate | null;
  copyOf?: ReviewTemplate | undefined;
  existingCodes: string[];
  onClose: () => void;
}) {
  const t = useTranslations('performance');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const source = template ?? copyOf ?? null;
  const frozen = !!template?.inUse;
  const [step, setStep] = useState<Step>('info');
  const [labels, setLabels] = useState(
    emptyLabels(
      copyOf
        ? Object.fromEntries(
            Object.entries(copyOf.labels).map(([l, v]) => [l, t('templates.copyOf', { name: v })]),
          )
        : template?.labels,
    ),
  );
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const [sections, setSections] = useState<Section[]>(source?.sections ?? []);
  const code =
    template?.code ??
    autoKey(labels.fr, existingCodes, { max: 30, fallback: 'GRILLE', upper: true });
  const issues = [
    ...(!labels.fr.trim() ? [t('templates.titleMissing')] : []),
    ...(sections.length === 0 ? [t('templates.noSection')] : []),
    ...templateIssues(withKeys(sections)).map(() => t('templates.duplicateSection')),
    ...sections.flatMap((s) =>
      !s.labels['fr']?.trim()
        ? [t('templates.sectionTitleMissing')]
        : s.type === 'QUESTIONS' && s.questions.some((q) => !q.labels['fr']?.trim())
          ? [t('templates.questionLabelMissing')]
          : s.type === 'QUESTIONS' &&
              s.questions.some(
                (q) =>
                  q.type === 'CHOICE' &&
                  ((q.choices ?? []).length < 2 ||
                    (q.choices ?? []).some((c) => !c.labels['fr']?.trim())),
              )
            ? [t('templates.choicesMissing')]
            : s.type === 'SKILLS' && (s.skills.length === 0 || s.skills.some((k) => !k.skillId))
              ? [t('templates.skillsMissing')]
              : [],
    ),
  ];
  const unique = [...new Set(issues)];
  const save = useMutation({
    mutationFn: () => {
      const clean = withKeys(sections);
      return performanceApi.saveTemplate(
        template?.id ?? null,
        template
          ? { labels: labelsBody(labels), isActive, ...(frozen ? {} : { sections: clean }) }
          : { code, labels: labelsBody(labels), isActive, sections: clean },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: performanceKeys.templates });
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const index = STEPS.indexOf(step);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={template ? label(template.labels) : t('templates.new')}
        description={frozen ? t('templates.frozen') : t('templates.wizardIntro')}
        closeLabel={tc('close')}
        className="max-w-4xl"
      >
        <ol className="flex flex-wrap gap-2" aria-label={t('templates.stepsLabel')}>
          {STEPS.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                aria-current={s === step ? 'step' : undefined}
                onClick={() => setStep(s)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  s === step
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'text-muted-foreground'
                }`}
              >
                {i + 1}. {t(`templates.steps.${s}`)}
              </button>
            </li>
          ))}
        </ol>

        {step === 'info' && (
          <div className="space-y-4">
            <LabelsFields id="tpl-labels" value={labels} onChange={setLabels} />
            <p className="text-xs text-muted-foreground">
              {t('templates.codeAuto')}{' '}
              <code dir="ltr" className="font-mono text-foreground">
                {code || '—'}
              </code>
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-primary)]"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              {t('templates.active')}
            </label>
          </div>
        )}

        {step === 'sections' && (
          <SectionsEditor sections={sections} onChange={setSections} disabled={frozen} />
        )}

        {step === 'preview' && <Preview labels={labels.fr} sections={sections} />}

        {step !== 'info' && unique.length > 0 && (
          <ul className="space-y-1 text-sm text-destructive">
            {unique.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={index === 0 ? onClose : () => setStep(STEPS[index - 1]!)}
          >
            {index === 0 ? tc('cancel') : t('templates.previous')}
          </Button>
          {index < STEPS.length - 1 ? (
            <Button
              disabled={step === 'info' && !labels.fr.trim()}
              onClick={() => setStep(STEPS[index + 1]!)}
            >
              {t('templates.next')}
            </Button>
          ) : (
            <Button disabled={unique.length > 0 || save.isPending} onClick={() => save.mutate()}>
              {tc('save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SectionsEditor({
  sections,
  onChange,
  disabled,
}: {
  sections: Section[];
  onChange: (s: Section[]) => void;
  disabled: boolean;
}) {
  const t = useTranslations('performance');
  const [dragged, setDragged] = useState<number | null>(null);
  const set = (i: number, next: Section) => onChange(sections.map((s, j) => (j === i ? next : s)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= sections.length || from === to) return;
    const next = [...sections];
    const [s] = next.splice(from, 1);
    next.splice(to, 0, s!);
    onChange(next);
  };
  // Sections uniques déjà présentes : non proposées une seconde fois
  const single = new Set(['OBJECTIVES', 'NEXT_OBJECTIVES', 'DEVELOPMENT', 'OVERALL']);
  const available = REVIEW_SECTION_TYPES.filter(
    (type) => !single.has(type) || !sections.some((s) => s.type === type),
  );
  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="sr-only">{t('templates.sections')}</legend>
      {sections.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('templates.sectionsEmpty')}</p>
      )}
      {sections.length > 1 && (
        <p className="text-xs text-muted-foreground">{t('templates.dragHint')}</p>
      )}
      {sections.map((s, i) => (
        <div
          key={i}
          role="group"
          aria-label={s.labels['fr'] || t(`sectionType.${s.type}`)}
          draggable={!disabled}
          onDragStart={() => setDragged(i)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragged !== null) move(dragged, i);
            setDragged(null);
          }}
          className={`space-y-3 rounded-lg border p-3 ${dragged === i ? 'opacity-50' : ''}`}
        >
          <div className="flex flex-wrap items-end gap-2">
            <GripVertical className="mb-2 size-4 cursor-grab text-muted-foreground" aria-hidden />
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
                onChange={(e) => set(i, { ...s, labels: { ...s.labels, fr: e.target.value } })}
              />
            </Field>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('templates.up')}
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('templates.down')}
              disabled={i === sections.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('templates.removeSection')}
              onClick={() => onChange(sections.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t(`sectionHint.${s.type}`)}</p>
          {s.type === 'QUESTIONS' && (
            <QuestionsEditor index={i} section={s} onChange={(n) => set(i, n)} />
          )}
          {s.type === 'SKILLS' && (
            <SkillsEditor index={i} section={s} onChange={(n) => set(i, n)} />
          )}
        </div>
      ))}
      <div className="space-y-2">
        <p className="text-sm font-medium">{t('templates.addSection')}</p>
        <div className="flex flex-wrap gap-2">
          {available.map((type) => (
            <Button
              key={type}
              variant="outline"
              size="sm"
              onClick={() => onChange([...sections, blank(type, t(`sectionType.${type}`))])}
            >
              <Plus aria-hidden />
              {t(`sectionType.${type}`)}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('templates.addSectionHint')}</p>
      </div>
    </fieldset>
  );
}

function QuestionsEditor({
  index,
  section,
  onChange,
}: {
  index: number;
  section: QuestionsSection;
  onChange: (s: QuestionsSection) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const setQ = (k: number, q: Question) =>
    onChange({ ...section, questions: section.questions.map((x, n) => (n === k ? q : x)) });
  const setChoices = (k: number, q: Question, choices: Choice[]) => setQ(k, { ...q, choices });
  return (
    <div className="space-y-3">
      <Field id={`sec-by-${index}`} label={t('templates.answeredBy')} className="max-w-xs">
        <Select
          id={`sec-by-${index}`}
          value={section.answeredBy}
          onChange={(e) =>
            onChange({ ...section, answeredBy: e.target.value as QuestionsSection['answeredBy'] })
          }
        >
          {ANSWERED_BY.map((a) => (
            <option key={a} value={a}>
              {t(`answeredBy.${a}`)}
            </option>
          ))}
        </Select>
      </Field>
      {section.questions.map((q, k) => (
        <div key={k} className="space-y-2 rounded-md bg-muted/50 p-2">
          <div className="grid gap-2 sm:grid-cols-[1fr_11rem_auto_auto]">
            <Input
              aria-label={t('templates.questionLabel', { n: k + 1 })}
              placeholder={tt('fields.question')}
              value={q.labels['fr'] ?? ''}
              onChange={(e) => setQ(k, { ...q, labels: { ...q.labels, fr: e.target.value } })}
            />
            <Select
              aria-label={t('templates.questionType', { n: k + 1 })}
              value={q.type}
              onChange={(e) => {
                const type = e.target.value as Question['type'];
                setQ(k, {
                  ...q,
                  type,
                  ...(type === 'CHOICE'
                    ? {
                        choices: q.choices?.length
                          ? q.choices
                          : [
                              { value: '', labels: { fr: '' } },
                              { value: '', labels: { fr: '' } },
                            ],
                      }
                    : { choices: undefined }),
                });
              }}
            >
              {QUESTION_TYPES.map((x) => (
                <option key={x} value={x}>
                  {tt(`questionType.${x}`)}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-primary)]"
                checked={q.required}
                onChange={(e) => setQ(k, { ...q, required: e.target.checked })}
              />
              {tt('fields.required')}
            </label>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('templates.removeQuestion', { n: k + 1 })}
              disabled={section.questions.length === 1}
              onClick={() =>
                onChange({ ...section, questions: section.questions.filter((_, n) => n !== k) })
              }
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
          {q.type === 'CHOICE' && (
            <div className="space-y-1.5 ps-4">
              {(q.choices ?? []).map((c, m) => (
                <div key={m} className="flex items-center gap-2">
                  <Input
                    aria-label={t('templates.choiceLabel', { n: m + 1 })}
                    placeholder={t('templates.choicePlaceholder', { n: m + 1 })}
                    className="max-w-sm"
                    value={c.labels['fr'] ?? ''}
                    onChange={(e) =>
                      setChoices(
                        k,
                        q,
                        (q.choices ?? []).map((x, n) =>
                          n === m ? { ...x, labels: { ...x.labels, fr: e.target.value } } : x,
                        ),
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('templates.removeChoice', { n: m + 1 })}
                    disabled={(q.choices ?? []).length <= 2}
                    onClick={() =>
                      setChoices(
                        k,
                        q,
                        (q.choices ?? []).filter((_, n) => n !== m),
                      )
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                size="sm"
                disabled={(q.choices ?? []).length >= 10}
                onClick={() =>
                  setChoices(k, q, [...(q.choices ?? []), { value: '', labels: { fr: '' } }])
                }
              >
                <Plus aria-hidden />
                {t('templates.addChoice')}
              </Button>
            </div>
          )}
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        disabled={section.questions.length >= 30}
        onClick={() =>
          onChange({
            ...section,
            questions: [
              ...section.questions,
              { key: '', type: 'RATING', labels: { fr: '' }, required: true },
            ],
          })
        }
      >
        <Plus aria-hidden />
        {tt('settings.addQuestion')}
      </Button>
    </div>
  );
}

function SkillsEditor({
  index,
  section,
  onChange,
}: {
  index: number;
  section: Extract<Section, { type: 'SKILLS' }>;
  onChange: (s: Extract<Section, { type: 'SKILLS' }>) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const label = useLabel();
  const skills = useQuery({ queryKey: trainingKeys.skills, queryFn: trainingApi.skills });
  return (
    <div className="space-y-2">
      {section.skills.map((k, n) => (
        <div key={n} className="flex items-end gap-2">
          <Select
            aria-label={`${tt('catalog.skill')} ${index + 1}.${n + 1}`}
            className="flex-1"
            value={k.skillId}
            onChange={(e) =>
              onChange({
                ...section,
                skills: section.skills.map((x, m) =>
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
              onChange({
                ...section,
                skills: section.skills.map((x, m) =>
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
              onChange({ ...section, skills: section.skills.filter((_, m) => m !== n) })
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
          onChange({ ...section, skills: [...section.skills, { skillId: '', expectedLevel: 3 }] })
        }
      >
        <Plus aria-hidden />
        {tt('catalog.addSkill')}
      </Button>
    </div>
  );
}

/** Aperçu de l'entretien tel que le collaborateur et le manager le verront (non saisissable) */
function Preview({ labels, sections }: { labels: string; sections: Section[] }) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const label = useLabel();
  const skills = useQuery({ queryKey: trainingKeys.skills, queryFn: trainingApi.skills });
  const skillName = (id: string) => label(skills.data?.find((s) => s.id === id)?.labels, '—');
  return (
    <div className="space-y-4" aria-label={t('templates.steps.preview')}>
      <p className="text-xs text-muted-foreground">{t('templates.previewIntro')}</p>
      <h3 className="text-lg font-semibold">{labels || '—'}</h3>
      {sections.map((s, i) => (
        <section key={i} className="space-y-2 rounded-lg border p-4">
          <h4 className="font-medium">
            {i + 1}. {s.labels['fr'] || t(`sectionType.${s.type}`)}
          </h4>
          <p className="text-xs text-muted-foreground">{t(`sectionHint.${s.type}`)}</p>
          {s.type === 'QUESTIONS' && (
            <div className="space-y-3">
              <p className="text-xs">
                {t('templates.answeredBy')} : {t(`answeredBy.${s.answeredBy}`)}
              </p>
              {s.questions.map((q, k) => (
                <div key={k} className="space-y-1">
                  <p className="text-sm">
                    {q.labels['fr'] || '—'}
                    {q.required && <span className="text-destructive"> *</span>}
                  </p>
                  {q.type === 'RATING' && (
                    <div className="flex gap-3 text-xs">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <label key={n} className="flex items-center gap-1">
                          <input type="radio" disabled /> {n}
                        </label>
                      ))}
                    </div>
                  )}
                  {q.type === 'YES_NO' && (
                    <div className="flex gap-3 text-xs">
                      <label className="flex items-center gap-1">
                        <input type="radio" disabled /> {t('templates.yes')}
                      </label>
                      <label className="flex items-center gap-1">
                        <input type="radio" disabled /> {t('templates.no')}
                      </label>
                    </div>
                  )}
                  {q.type === 'CHOICE' && (
                    <Select disabled aria-label={q.labels['fr'] ?? ''} className="max-w-sm">
                      {(q.choices ?? []).map((c, m) => (
                        <option key={m}>{c.labels['fr'] || '—'}</option>
                      ))}
                    </Select>
                  )}
                  {q.type === 'TEXT' && (
                    <Textarea disabled rows={2} aria-label={q.labels['fr'] ?? ''} />
                  )}
                </div>
              ))}
            </div>
          )}
          {s.type === 'SKILLS' && (
            <ul className="space-y-1 text-sm">
              {s.skills.map((k, n) => (
                <li key={n} className="flex justify-between gap-2">
                  <span>{skillName(k.skillId)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('templates.expectedLevel')} : {tt(`skills.levels.${k.expectedLevel}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {s.type === 'OVERALL' && (
            <div className="flex flex-wrap gap-2 text-xs">
              {[1, 2, 3, 4, 5].map((n) => (
                <Badge key={n} tone="neutral">
                  {t(`ratings.${n}`)}
                </Badge>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
