'use client';

import {
  ATTESTATION_VARIABLES,
  type AttestationSettings,
  DEFAULT_ATTESTATION,
  EVALUATION_KINDS,
  EVALUATION_RESPONDENTS,
  QUESTION_TYPES,
  type Question,
  type Questionnaire,
  SKILL_KINDS,
  TRAINING_PROVIDER_TYPES,
  notificationTemplateIssues,
} from '@ghr/contracts';
import { type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { openPdf } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { LabelsFields, type LabelsValue, emptyLabels, labelsBody } from './shared';

type FieldDef =
  | { key: string; kind: 'text'; required?: boolean; max?: number; createOnly?: boolean }
  | { key: string; kind: 'labels' }
  | { key: string; kind: 'checkbox' }
  | {
      key: string;
      kind: 'select';
      options: { value: string; label: string }[];
      required?: boolean;
    };

type Row = { id: string } & Record<string, unknown>;

/** Éditeur générique d'un référentiel (création, modification) */
function RefDialog({
  title,
  fields,
  row,
  save,
  onClose,
}: {
  title: string;
  fields: FieldDef[];
  row: Row | null;
  save: (id: string | null, body: Record<string, unknown>) => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [v, setV] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        f.kind === 'labels'
          ? emptyLabels(row?.[f.key] as Record<string, string> | undefined)
          : f.kind === 'checkbox'
            ? ((row?.[f.key] as boolean | undefined) ?? (f.key === 'isActive' ? true : false))
            : ((row?.[f.key] as string | null | undefined) ??
              (f.kind === 'select' ? (f.options[0]?.value ?? '') : '')),
      ]),
    ),
  );
  const mutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {};
      for (const f of fields) {
        if (row && f.kind === 'text' && f.createOnly) continue;
        const value = v[f.key];
        body[f.key] =
          f.kind === 'labels'
            ? labelsBody(value as LabelsValue)
            : f.kind === 'text'
              ? (value as string).trim() || (f.required ? '' : null)
              : value;
      }
      return save(row?.id ?? null, body);
    },
    onSuccess: () => {
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const ready = fields.every((f) =>
    f.kind === 'labels'
      ? (v[f.key] as LabelsValue).fr.trim()
      : f.kind === 'text' && f.required && !(row && f.createOnly)
        ? String(v[f.key] ?? '').trim()
        : true,
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} closeLabel={tc('close')} className="max-w-2xl">
        <div className="space-y-3">
          {fields.map((f) => {
            const id = `ref-${f.key}`;
            if (f.kind === 'labels')
              return (
                <LabelsFields
                  key={f.key}
                  id={id}
                  value={v[f.key] as LabelsValue}
                  onChange={(next) => setV({ ...v, [f.key]: next })}
                />
              );
            if (f.kind === 'checkbox')
              return (
                <label key={f.key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={v[f.key] as boolean}
                    onChange={(e) => setV({ ...v, [f.key]: e.target.checked })}
                  />
                  {t(`fields.${f.key}`)}
                </label>
              );
            if (f.kind === 'select')
              return (
                <Field key={f.key} id={id} label={t(`fields.${f.key}`)}>
                  <Select
                    id={id}
                    value={v[f.key] as string}
                    onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                  >
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              );
            if (row && f.createOnly) return null;
            return (
              <Field key={f.key} id={id} label={t(`fields.${f.key}`)}>
                <Input
                  id={id}
                  maxLength={f.max ?? 200}
                  value={(v[f.key] as string) ?? ''}
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                />
              </Field>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!ready || mutation.isPending} onClick={() => mutation.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Carte d'un référentiel : liste, ajout, modification */
function RefCard<T extends Row>({
  title,
  queryKey,
  load,
  save,
  fields,
  describe,
  extra,
}: {
  title: string;
  queryKey: QueryKey;
  load: () => Promise<T[]>;
  save: (id: string | null, body: Record<string, unknown>) => Promise<unknown>;
  fields: FieldDef[];
  describe: (row: T) => ReactNode;
  extra?: ReactNode;
}) {
  const t = useTranslations('training');
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey, queryFn: load });
  const [editing, setEditing] = useState<T | 'new' | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        <div className="flex gap-2">
          {extra}
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('add')}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {(list.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('emptyList')}</p>
        ) : (
          <ul className="divide-y">
            {list.data!.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0 text-sm">{describe(row)}</div>
                <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                  {t('edit')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing && (
        <RefDialog
          title={editing === 'new' ? `${title} — ${t('add')}` : title}
          fields={fields}
          row={editing === 'new' ? null : editing}
          save={async (id, body) => {
            const r = await save(id, body);
            await queryClient.invalidateQueries({ queryKey });
            return r;
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

const inactive = (row: Row, t: (k: string) => string) =>
  row['isActive'] === false ? (
    <Badge tone="warning" className="ms-2">
      {t('inactive')}
    </Badge>
  ) : null;

export function TrainingSettingsPanel({ catalog, skills }: { catalog: boolean; skills: boolean }) {
  const t = useTranslations('training');
  const label = useLabel();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const categories = useQuery({
    queryKey: trainingKeys.categories,
    queryFn: trainingApi.categories,
    enabled: skills,
  });
  const install = useMutation({
    mutationFn: trainingApi.installReasons,
    onSuccess: (data) => {
      queryClient.setQueryData(trainingKeys.reasons, data);
      toast.success(t('saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const code: FieldDef = { key: 'code', kind: 'text', required: true, max: 30, createOnly: true };
  const labels: FieldDef = { key: 'labels', kind: 'labels' };
  const active: FieldDef = { key: 'isActive', kind: 'checkbox' };
  return (
    <div className="space-y-4">
      {catalog && (
        <>
          <RefCard
            title={t('settings.domains')}
            queryKey={trainingKeys.domains}
            load={trainingApi.domains}
            save={trainingApi.saveDomain}
            fields={[code, labels, active]}
            describe={(r) => (
              <>
                {label(r.labels)} <span className="text-muted-foreground">({r.code})</span>
                {inactive(r, t)}
              </>
            )}
          />
          <RefCard
            title={t('settings.providers')}
            queryKey={trainingKeys.providers}
            load={trainingApi.providers}
            save={trainingApi.saveProvider}
            fields={[
              { key: 'name', kind: 'text', required: true, max: 150 },
              {
                key: 'type',
                kind: 'select',
                options: TRAINING_PROVIDER_TYPES.map((x) => ({
                  value: x,
                  label: t(`providerType.${x}`),
                })),
              },
              { key: 'email', kind: 'text', max: 200 },
              { key: 'phone', kind: 'text', max: 40 },
              { key: 'registrationNumber', kind: 'text', max: 60 },
              active,
            ]}
            describe={(r) => (
              <>
                {r.name}{' '}
                <span className="text-muted-foreground">· {t(`providerType.${r.type}`)}</span>
                {inactive(r, t)}
              </>
            )}
          />
          <RefCard
            title={t('settings.reasons')}
            queryKey={trainingKeys.reasons}
            load={trainingApi.reasons}
            save={trainingApi.saveReason}
            fields={[code, labels, { key: 'requiresDetails', kind: 'checkbox' }, active]}
            describe={(r) => (
              <>
                {label(r.labels)} <span className="text-muted-foreground">({r.code})</span>
                {r.requiresDetails && (
                  <Badge tone="neutral" className="ms-2">
                    {t('fields.requiresDetails')}
                  </Badge>
                )}
                {inactive(r, t)}
              </>
            )}
            extra={
              <Button
                size="sm"
                variant="outline"
                disabled={install.isPending}
                onClick={() => install.mutate()}
              >
                {t('settings.standardReasons')}
              </Button>
            }
          />
          <QuestionnairesCard />
          <AttestationCard />
        </>
      )}
      {skills && (
        <>
          <RefCard
            title={t('settings.categories')}
            queryKey={trainingKeys.categories}
            load={trainingApi.categories}
            save={trainingApi.saveCategory}
            fields={[
              code,
              labels,
              {
                key: 'kind',
                kind: 'select',
                options: SKILL_KINDS.map((x) => ({ value: x, label: t(`skillKind.${x}`) })),
              },
            ]}
            describe={(r) => (
              <>
                {label(r.labels)}{' '}
                <span className="text-muted-foreground">· {t(`skillKind.${r.kind}`)}</span>
              </>
            )}
          />
          <RefCard
            title={t('settings.skills')}
            queryKey={trainingKeys.skills}
            load={trainingApi.skills}
            save={trainingApi.saveSkill}
            fields={[
              code,
              labels,
              {
                key: 'categoryId',
                kind: 'select',
                options: (categories.data ?? []).map((c) => ({
                  value: c.id,
                  label: label(c.labels),
                })),
              },
              { key: 'description', kind: 'text', max: 1000 },
              active,
            ]}
            describe={(r) => {
              const cat = categories.data?.find((c) => c.id === r.categoryId);
              return (
                <>
                  {label(r.labels)}{' '}
                  <span className="text-muted-foreground">
                    ({r.code}){cat ? ` · ${label(cat.labels)}` : ''}
                  </span>
                  {inactive(r, t)}
                </>
              );
            }}
          />
        </>
      )}
    </div>
  );
}

function QuestionnairesCard() {
  const t = useTranslations('training');
  const label = useLabel();
  const list = useQuery({
    queryKey: trainingKeys.questionnaires,
    queryFn: trainingApi.questionnaires,
  });
  const [editing, setEditing] = useState<Questionnaire | 'new' | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('settings.questionnaires')}</CardTitle>
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          {t('add')}
        </Button>
      </CardHeader>
      <CardContent>
        {(list.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('emptyList')}</p>
        ) : (
          <ul className="divide-y">
            {list.data!.map((q) => (
              <li
                key={q.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
              >
                <span>
                  {label(q.labels)}{' '}
                  <span className="text-muted-foreground">
                    · {t(`evaluationKind.${q.kind}`)} · {t(`respondent.${q.respondent}`)} ·{' '}
                    {t('settings.questionCount', { count: q.questions.length })}
                  </span>
                  {q.inUse && (
                    <Badge tone="neutral" className="ms-2">
                      {t('settings.inUse')}
                    </Badge>
                  )}
                </span>
                <Button size="sm" variant="ghost" onClick={() => setEditing(q)}>
                  {t('edit')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing && (
        <QuestionnaireDialog
          questionnaire={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function QuestionnaireDialog({
  questionnaire,
  onClose,
}: {
  questionnaire: Questionnaire | null;
  onClose: () => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const frozen = !!questionnaire?.inUse;
  const [code, setCode] = useState(questionnaire?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(questionnaire?.labels));
  const [kind, setKind] = useState(questionnaire?.kind ?? 'HOT');
  const [respondent, setRespondent] = useState(questionnaire?.respondent ?? 'PARTICIPANT');
  const [isActive, setIsActive] = useState(questionnaire?.isActive ?? true);
  const [questions, setQuestions] = useState<(Question & { text: string })[]>(
    (
      questionnaire?.questions ?? [
        { key: 'q1', type: 'RATING', labels: { fr: '' }, required: true },
      ]
    ).map((q) => ({
      ...q,
      text: (q.labels as Record<string, string>)['fr'] ?? '',
    })),
  );
  const update = (i: number, patch: Partial<Question & { text: string }>) =>
    setQuestions(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const save = useMutation({
    mutationFn: () => {
      const qs = questions.map(({ text, ...q }) => ({
        key: q.key,
        type: q.type,
        labels: { ...(q.labels as Record<string, string>), fr: text.trim() },
        required: q.required,
        ...(q.type === 'CHOICE' ? { choices: q.choices ?? [] } : {}),
      }));
      return trainingApi.saveQuestionnaire(
        questionnaire?.id ?? null,
        questionnaire
          ? {
              labels: labelsBody(labels),
              isActive,
              ...(frozen ? {} : { questions: qs, respondent }),
            }
          : { code, labels: labelsBody(labels), kind, respondent, questions: qs, isActive },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: trainingKeys.questionnaires });
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const keys = questions.map((q) => q.key);
  const valid =
    labels.fr.trim() &&
    (questionnaire || code.trim()) &&
    questions.length > 0 &&
    new Set(keys).size === keys.length &&
    questions.every(
      (q) =>
        /^[a-z][a-z0-9_]{0,39}$/.test(q.key) &&
        q.text.trim() &&
        (q.type !== 'CHOICE' ||
          ((q.choices ?? []).length >= 2 &&
            (q.choices ?? []).every(
              (c) => /^[A-Za-z0-9_-]{1,40}$/.test(c.value) && c.labels['fr'],
            ))),
    );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={questionnaire ? label_(questionnaire) : t('settings.newQuestionnaire')}
        description={frozen ? t('settings.frozen') : undefined}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {!questionnaire && (
              <Field id="qn-code" label={t('code')}>
                <Input
                  id="qn-code"
                  maxLength={30}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
            )}
            <Field id="qn-kind" label={t('fields.kind')}>
              <Select
                id="qn-kind"
                value={kind}
                disabled={!!questionnaire}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                {EVALUATION_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`evaluationKind.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="qn-respondent" label={t('fields.respondent')}>
              <Select
                id="qn-respondent"
                value={respondent}
                disabled={frozen}
                onChange={(e) => setRespondent(e.target.value as typeof respondent)}
              >
                {EVALUATION_RESPONDENTS.map((k) => (
                  <option key={k} value={k}>
                    {t(`respondent.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <LabelsFields id="qn-labels" value={labels} onChange={setLabels} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-primary)]"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
          <fieldset disabled={frozen} className="space-y-3">
            <legend className="text-sm font-medium">{t('settings.questions')}</legend>
            {questions.map((q, i) => (
              <div key={i} className="space-y-2 rounded-lg border p-3">
                <div className="grid gap-2 sm:grid-cols-[8rem_10rem_1fr_auto]">
                  <Field id={`q-key-${i}`} label={t('fields.key')}>
                    <Input
                      id={`q-key-${i}`}
                      maxLength={40}
                      value={q.key}
                      onChange={(e) => update(i, { key: e.target.value })}
                    />
                  </Field>
                  <Field id={`q-type-${i}`} label={t('fields.type')}>
                    <Select
                      id={`q-type-${i}`}
                      value={q.type}
                      onChange={(e) => update(i, { type: e.target.value as Question['type'] })}
                    >
                      {QUESTION_TYPES.map((x) => (
                        <option key={x} value={x}>
                          {t(`questionType.${x}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id={`q-text-${i}`} label={t('fields.question')}>
                    <Input
                      id={`q-text-${i}`}
                      maxLength={200}
                      value={q.text}
                      onChange={(e) => update(i, { text: e.target.value })}
                    />
                  </Field>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-end"
                    aria-label={t('remove')}
                    onClick={() => setQuestions(questions.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={q.required}
                    onChange={(e) => update(i, { required: e.target.checked })}
                  />
                  {t('fields.required')}
                </label>
                {q.type === 'CHOICE' && (
                  <Field
                    id={`q-choices-${i}`}
                    label={t('fields.choices')}
                    hint={t('settings.choicesHint')}
                  >
                    <Input
                      id={`q-choices-${i}`}
                      value={(q.choices ?? [])
                        .map((c) => `${c.value}=${c.labels['fr'] ?? ''}`)
                        .join('; ')}
                      onChange={(e) =>
                        update(i, {
                          choices: e.target.value
                            .split(';')
                            .map((part) => part.split('='))
                            .filter(([v]) => v && v.trim())
                            .map(([v, l]) => ({
                              value: v!.trim(),
                              labels: { fr: (l ?? v!).trim() },
                            })),
                        })
                      }
                    />
                  </Field>
                )}
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setQuestions([
                  ...questions,
                  {
                    key: `q${questions.length + 1}`,
                    type: 'RATING',
                    labels: { fr: '' },
                    required: true,
                    text: '',
                  },
                ])
              }
            >
              <Plus aria-hidden />
              {t('settings.addQuestion')}
            </Button>
          </fieldset>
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

const label_ = (q: Questionnaire) => q.labels['fr'] ?? q.code;

function AttestationCard() {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const current = useQuery({
    queryKey: trainingKeys.attestation,
    queryFn: trainingApi.attestation,
  });
  const [d, setD] = useState<AttestationSettings>(DEFAULT_ATTESTATION);
  useEffect(() => {
    if (current.data) setD(current.data);
  }, [current.data]);
  const issues = notificationTemplateIssues(d.body, ATTESTATION_VARIABLES);
  const save = useMutation({
    mutationFn: () => trainingApi.saveAttestation(d),
    onSuccess: (data) => {
      queryClient.setQueryData(trainingKeys.attestation, data);
      toast.success(t('saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const preview = useMutation({
    mutationFn: () => trainingApi.previewAttestation(d),
    onSuccess: ({ blob, fileName }) => openPdf(blob, fileName),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settings.attestation')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('settings.attestationIntro')}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Field id="att-title" label={t('fields.title')}>
          <Input
            id="att-title"
            maxLength={120}
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
          />
        </Field>
        <Field
          id="att-body"
          label={t('fields.body')}
          hint={`${t('settings.variables')} ${ATTESTATION_VARIABLES.map((v) => `{{${v}}}`).join(' ')}`}
        >
          <Textarea
            id="att-body"
            rows={5}
            maxLength={3000}
            value={d.body}
            onChange={(e) => setD({ ...d, body: e.target.value })}
          />
        </Field>
        {issues.length > 0 && (
          <p className="text-sm text-destructive">{t('settings.attestationInvalid')}</p>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="att-signatory" label={t('fields.signatoryName')}>
            <Input
              id="att-signatory"
              maxLength={120}
              value={d.signatoryName ?? ''}
              onChange={(e) => setD({ ...d, signatoryName: e.target.value || null })}
            />
          </Field>
          <Field id="att-signatory-title" label={t('fields.signatoryTitle')}>
            <Input
              id="att-signatory-title"
              maxLength={120}
              value={d.signatoryTitle ?? ''}
              onChange={(e) => setD({ ...d, signatoryTitle: e.target.value || null })}
            />
          </Field>
          <Field id="att-city" label={t('fields.city')}>
            <Input
              id="att-city"
              maxLength={80}
              value={d.city ?? ''}
              onChange={(e) => setD({ ...d, city: e.target.value || null })}
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={issues.length > 0 || preview.isPending}
            onClick={() => preview.mutate()}
          >
            <Eye aria-hidden />
            {t('settings.preview')}
          </Button>
          <Button
            disabled={issues.length > 0 || !d.title.trim() || !d.body.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
