'use client';

import {
  DEFAULT_FEEDBACK_QUESTIONS,
  type FeedbackTemplate,
  type PotentialCriterion,
  type Question,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { LabelsFields, emptyLabels, labelsBody } from '@/features/training/shared';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { talentApi, talentKeys } from './api';

const KEY = /^[a-z][a-z0-9_]{0,29}$/;

function CriteriaCard() {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: talentKeys.settings, queryFn: talentApi.settings });
  const [criteria, setCriteria] = useState<PotentialCriterion[]>([]);
  const [threshold, setThreshold] = useState(3);
  useEffect(() => {
    if (settings.data) {
      setCriteria(settings.data.criteria);
      setThreshold(settings.data.anonymityThreshold);
    }
  }, [settings.data]);
  const save = useMutation({
    mutationFn: () => talentApi.saveSettings({ criteria, anonymityThreshold: threshold }),
    onSuccess: (s) => {
      queryClient.setQueryData(talentKeys.settings, s);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const update = (i: number, patch: Partial<PotentialCriterion>) =>
    setCriteria(criteria.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const keys = criteria.map((c) => c.key);
  const valid =
    criteria.length > 0 &&
    criteria.some((c) => c.isActive) &&
    new Set(keys).size === keys.length &&
    criteria.every((c) => KEY.test(c.key) && c.labels['fr']?.trim());
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settings.criteria')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('settings.criteriaHelp')}</p>
        {criteria.map((c, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[8rem_1fr_1fr_auto_auto]">
            <Field id={`cr-key-${i}`} label={t('key')}>
              <Input
                id={`cr-key-${i}`}
                value={c.key}
                maxLength={30}
                onChange={(e) => update(i, { key: e.target.value })}
              />
            </Field>
            <Field id={`cr-label-${i}`} label={t('settings.criterionLabel')}>
              <Input
                id={`cr-label-${i}`}
                value={c.labels['fr'] ?? ''}
                maxLength={200}
                onChange={(e) => update(i, { labels: { ...c.labels, fr: e.target.value } })}
              />
            </Field>
            <Field id={`cr-desc-${i}`} label={t('settings.criterionDescription')}>
              <Input
                id={`cr-desc-${i}`}
                value={c.description ?? ''}
                maxLength={500}
                onChange={(e) => update(i, { description: e.target.value || null })}
              />
            </Field>
            <label className="flex h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={c.isActive}
                onChange={(e) => update(i, { isActive: e.target.checked })}
              />
              {t('active')}
            </label>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('remove', { name: c.labels['fr'] ?? c.key })}
              onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          disabled={criteria.length >= 10}
          onClick={() =>
            setCriteria([
              ...criteria,
              {
                key: `critere_${criteria.length + 1}`,
                labels: { fr: '' },
                description: null,
                isActive: true,
              },
            ])
          }
        >
          <Plus aria-hidden />
          {t('settings.addCriterion')}
        </Button>
        <Field
          id="cr-threshold"
          label={t('settings.threshold')}
          hint={t('settings.thresholdHelp')}
          className="max-w-xs"
        >
          <Input
            id="cr-threshold"
            type="number"
            min={2}
            max={10}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          />
        </Field>
        <Button
          disabled={!valid || threshold < 2 || threshold > 10 || save.isPending}
          onClick={() => save.mutate()}
        >
          {tc('save')}
        </Button>
      </CardContent>
    </Card>
  );
}

type EditableQuestion = {
  key: string;
  type: 'RATING' | 'TEXT' | 'YES_NO';
  text: string;
  required: boolean;
};
const toEditable = (
  q: Question | (typeof DEFAULT_FEEDBACK_QUESTIONS)[number],
): EditableQuestion => ({
  key: q.key,
  type: (q.type === 'CHOICE' ? 'TEXT' : q.type) as EditableQuestion['type'],
  text: (q.labels as Record<string, string>)['fr'] ?? '',
  required: q.required ?? true,
});

function TemplateDialog({
  template,
  onClose,
}: {
  template: FeedbackTemplate | null;
  onClose: () => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(template?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(template?.labels));
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const [questions, setQuestions] = useState<EditableQuestion[]>(
    (template?.questions ?? DEFAULT_FEEDBACK_QUESTIONS).map(toEditable),
  );
  const original = new Map(
    (template?.questions ?? DEFAULT_FEEDBACK_QUESTIONS).map((q) => [q.key, q.labels]),
  );
  const update = (i: number, patch: Partial<EditableQuestion>) =>
    setQuestions(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const save = useMutation({
    mutationFn: () => {
      const qs = questions.map((q) => ({
        key: q.key,
        type: q.type,
        required: q.required,
        labels: {
          ...(original.get(q.key) as Record<string, string> | undefined),
          fr: q.text.trim(),
        },
      }));
      return talentApi.saveTemplate(
        template?.id ?? null,
        template
          ? { labels: labelsBody(labels), isActive, questions: qs }
          : { code, labels: labelsBody(labels), isActive, questions: qs },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.templates });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const keys = questions.map((q) => q.key);
  const valid =
    labels.fr.trim() &&
    (template || code.trim()) &&
    questions.length > 0 &&
    new Set(keys).size === keys.length &&
    questions.every((q) => KEY.test(q.key) && q.text.trim());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={template ? template.code : t('settings.newTemplate')}
        description={t('settings.templateHelp')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          {!template && (
            <Field id="ft-code" label={t('code')} className="max-w-xs">
              <Input
                id="ft-code"
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
          )}
          <LabelsFields id="ft-labels" value={labels} onChange={setLabels} />
          {questions.map((q, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[8rem_9rem_1fr_auto_auto]">
              <Field id={`fq-key-${i}`} label={t('key')}>
                <Input
                  id={`fq-key-${i}`}
                  value={q.key}
                  maxLength={30}
                  onChange={(e) => update(i, { key: e.target.value })}
                />
              </Field>
              <Field id={`fq-type-${i}`} label={t('settings.questionType')}>
                <Select
                  id={`fq-type-${i}`}
                  value={q.type}
                  onChange={(e) => update(i, { type: e.target.value as EditableQuestion['type'] })}
                >
                  {(['RATING', 'YES_NO', 'TEXT'] as const).map((x) => (
                    <option key={x} value={x}>
                      {t(`questionTypes.${x}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id={`fq-text-${i}`} label={t('settings.questionText')}>
                <Input
                  id={`fq-text-${i}`}
                  value={q.text}
                  maxLength={200}
                  onChange={(e) => update(i, { text: e.target.value })}
                />
              </Field>
              <label className="flex h-9 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={q.required}
                  onChange={(e) => update(i, { required: e.target.checked })}
                />
                {t('settings.required')}
              </label>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('remove', { name: q.text || q.key })}
                onClick={() => setQuestions(questions.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            disabled={questions.length >= 30}
            onClick={() =>
              setQuestions([
                ...questions,
                { key: `q${questions.length + 1}`, type: 'RATING', text: '', required: true },
              ])
            }
          >
            <Plus aria-hidden />
            {t('settings.addQuestion')}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TemplatesCard() {
  const t = useTranslations('talent');
  const label = useLabel();
  const templates = useQuery({
    queryKey: talentKeys.templates,
    queryFn: () => talentApi.templates(),
  });
  const [edit, setEdit] = useState<FeedbackTemplate | 'new' | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('settings.templates')}</CardTitle>
        <Button size="sm" onClick={() => setEdit('new')}>
          <Plus aria-hidden />
          {t('settings.newTemplate')}
        </Button>
      </CardHeader>
      <CardContent>
        {(templates.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">{t('settings.noTemplate')}</p>
        )}
        <ul className="divide-y">
          {(templates.data ?? []).map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span>
                <span className="block font-medium">{label(x.labels)}</span>
                <span className="block text-xs text-muted-foreground">
                  {x.code} · {t('settings.questionCount', { count: x.questions.length })}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {!x.isActive && <Badge>{t('inactive')}</Badge>}
                <Button size="sm" variant="outline" onClick={() => setEdit(x)}>
                  {t('edit')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {edit && (
        <TemplateDialog template={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />
      )}
    </Card>
  );
}

export function SettingsPanel() {
  return (
    <div className="space-y-4">
      <CriteriaCard />
      <TemplatesCard />
    </div>
  );
}
