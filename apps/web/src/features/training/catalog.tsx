'use client';

import { type Course, TRAINING_MODALITIES } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { useMoney } from './shared';

/** Catalogue des formations (lecture pour tous ; création et modification par le gestionnaire) */
export function CatalogPanel({ canManage }: { canManage: boolean }) {
  const t = useTranslations('training');
  const label = useLabel();
  const money = useMoney();
  const courses = useQuery({
    queryKey: trainingKeys.courses(canManage),
    queryFn: () => trainingApi.courses(canManage),
  });
  const domains = useQuery({ queryKey: trainingKeys.domains, queryFn: trainingApi.domains });
  const [editing, setEditing] = useState<Course | 'new' | null>(null);
  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('catalog.new')}
          </Button>
        </div>
      )}
      {(courses.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('catalog.empty')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(courses.data ?? []).map((c) => {
          const domain = domains.data?.find((d) => d.id === c.domainId);
          return (
            <Card key={c.id}>
              <CardContent className="space-y-2 pt-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">{c.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.code}
                      {domain ? ` · ${label(domain.labels)}` : ''}
                      {c.providerName ? ` · ${c.providerName}` : ''}
                    </p>
                  </div>
                  {canManage && (
                    <Button size="sm" variant="outline" onClick={() => setEditing(c)}>
                      {t('edit')}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="neutral">{t(`modality.${c.modality}`)}</Badge>
                  <Badge tone="neutral">
                    {t('sessions.hoursValue', { hours: c.durationHours })}
                  </Badge>
                  {c.indicativeCost !== null && (
                    <Badge tone="neutral">{money(c.indicativeCost, c.currencyCode)}</Badge>
                  )}
                  {!c.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
                </div>
                {c.objectives && (
                  <p className="line-clamp-3 whitespace-pre-line text-sm text-muted-foreground">
                    {c.objectives}
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {editing && (
        <CourseDialog
          course={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function CourseDialog({ course, onClose }: { course: Course | null; onClose: () => void }) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const domains = useQuery({ queryKey: trainingKeys.domains, queryFn: trainingApi.domains });
  const providers = useQuery({ queryKey: trainingKeys.providers, queryFn: trainingApi.providers });
  const questionnaires = useQuery({
    queryKey: trainingKeys.questionnaires,
    queryFn: trainingApi.questionnaires,
  });
  const skills = useQuery({ queryKey: trainingKeys.skills, queryFn: trainingApi.skills });
  const [d, setD] = useState({
    code: course?.code ?? '',
    title: course?.title ?? '',
    description: course?.description ?? '',
    objectives: course?.objectives ?? '',
    domainId: course?.domainId ?? '',
    providerId: course?.providerId ?? '',
    modality: course?.modality ?? 'IN_PERSON',
    durationHours: course ? String(course.durationHours) : '',
    indicativeCost: course?.indicativeCost !== null && course ? String(course.indicativeCost) : '',
    currencyCode: course?.currencyCode ?? '',
    hotQuestionnaireId: course?.hotQuestionnaireId ?? '',
    coldQuestionnaireId: course?.coldQuestionnaireId ?? '',
    coldDelayDays: String(course?.coldDelayDays ?? 90),
    isActive: course?.isActive ?? true,
  });
  const [courseSkills, setCourseSkills] = useState(course?.skills ?? []);
  const num = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: d.title,
        description: d.description || null,
        objectives: d.objectives || null,
        domainId: d.domainId || null,
        providerId: d.providerId || null,
        modality: d.modality,
        durationHours: num(d.durationHours),
        indicativeCost: num(d.indicativeCost),
        currencyCode: d.indicativeCost.trim() ? d.currencyCode.toUpperCase() || null : null,
        hotQuestionnaireId: d.hotQuestionnaireId || null,
        coldQuestionnaireId: d.coldQuestionnaireId || null,
        coldDelayDays: num(d.coldDelayDays) ?? 90,
        skills: courseSkills,
        isActive: d.isActive,
      };
      return trainingApi.saveCourse(course?.id ?? null, course ? body : { ...body, code: d.code });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'training', 'courses'] });
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const ready = (course || d.code.trim()) && d.title.trim() && num(d.durationHours);
  const q = (kind: 'HOT' | 'COLD') =>
    (questionnaires.data ?? []).filter((x) => x.kind === kind && x.isActive);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={course ? course.title : t('catalog.new')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {!course && (
            <Field id="course-code" label={t('code')}>
              <Input
                id="course-code"
                maxLength={30}
                value={d.code}
                onChange={(e) => setD({ ...d, code: e.target.value })}
              />
            </Field>
          )}
          <Field
            id="course-title"
            label={t('catalog.title')}
            className={course ? 'sm:col-span-2' : ''}
          >
            <Input
              id="course-title"
              maxLength={200}
              value={d.title}
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </Field>
          <Field id="course-domain" label={t('catalog.domain')}>
            <Select
              id="course-domain"
              value={d.domainId}
              onChange={(e) => setD({ ...d, domainId: e.target.value })}
            >
              <option value="">—</option>
              {(domains.data ?? [])
                .filter((x) => x.isActive || x.id === d.domainId)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels)}
                  </option>
                ))}
            </Select>
          </Field>
          <Field id="course-provider" label={t('catalog.provider')}>
            <Select
              id="course-provider"
              value={d.providerId}
              onChange={(e) => setD({ ...d, providerId: e.target.value })}
            >
              <option value="">—</option>
              {(providers.data ?? [])
                .filter((x) => x.isActive || x.id === d.providerId)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field id="course-modality" label={t('catalog.modality')}>
            <Select
              id="course-modality"
              value={d.modality}
              onChange={(e) => setD({ ...d, modality: e.target.value as typeof d.modality })}
            >
              {TRAINING_MODALITIES.map((m) => (
                <option key={m} value={m}>
                  {t(`modality.${m}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="course-hours" label={t('catalog.duration')}>
            <Input
              id="course-hours"
              inputMode="decimal"
              value={d.durationHours}
              onChange={(e) => setD({ ...d, durationHours: e.target.value })}
            />
          </Field>
          <Field id="course-cost" label={t('catalog.cost')}>
            <Input
              id="course-cost"
              inputMode="decimal"
              value={d.indicativeCost}
              onChange={(e) => setD({ ...d, indicativeCost: e.target.value })}
            />
          </Field>
          <Field id="course-currency" label={t('catalog.currency')}>
            <Input
              id="course-currency"
              maxLength={3}
              value={d.currencyCode}
              onChange={(e) => setD({ ...d, currencyCode: e.target.value })}
            />
          </Field>
          <Field id="course-hot" label={t('catalog.hot')}>
            <Select
              id="course-hot"
              value={d.hotQuestionnaireId}
              onChange={(e) => setD({ ...d, hotQuestionnaireId: e.target.value })}
            >
              <option value="">{t('catalog.none')}</option>
              {q('HOT').map((x) => (
                <option key={x.id} value={x.id}>
                  {label(x.labels)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="course-cold" label={t('catalog.cold')}>
            <Select
              id="course-cold"
              value={d.coldQuestionnaireId}
              onChange={(e) => setD({ ...d, coldQuestionnaireId: e.target.value })}
            >
              <option value="">{t('catalog.none')}</option>
              {q('COLD').map((x) => (
                <option key={x.id} value={x.id}>
                  {label(x.labels)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="course-delay" label={t('catalog.coldDelay')}>
            <Input
              id="course-delay"
              inputMode="numeric"
              value={d.coldDelayDays}
              onChange={(e) => setD({ ...d, coldDelayDays: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-primary)]"
              checked={d.isActive}
              onChange={(e) => setD({ ...d, isActive: e.target.checked })}
            />
            {t('active')}
          </label>
          <Field id="course-objectives" label={t('catalog.objectives')} className="sm:col-span-2">
            <Textarea
              id="course-objectives"
              rows={3}
              maxLength={4000}
              value={d.objectives}
              onChange={(e) => setD({ ...d, objectives: e.target.value })}
            />
          </Field>
          <Field id="course-description" label={t('catalog.description')} className="sm:col-span-2">
            <Textarea
              id="course-description"
              rows={3}
              maxLength={4000}
              value={d.description}
              onChange={(e) => setD({ ...d, description: e.target.value })}
            />
          </Field>
          <div className="space-y-2 sm:col-span-2">
            <p className="text-sm font-medium">{t('catalog.skills')}</p>
            {courseSkills.map((s, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field id={`course-skill-${i}`} label={t('catalog.skill')} className="flex-1">
                  <Select
                    id={`course-skill-${i}`}
                    value={s.skillId}
                    onChange={(e) =>
                      setCourseSkills(
                        courseSkills.map((x, j) =>
                          j === i ? { ...x, skillId: e.target.value } : x,
                        ),
                      )
                    }
                  >
                    <option value="">{t('picker.choose')}</option>
                    {(skills.data ?? [])
                      .filter((x) => x.isActive)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {label(x.labels)}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field id={`course-level-${i}`} label={t('skills.level')} className="w-40">
                  <Select
                    id={`course-level-${i}`}
                    value={s.level}
                    onChange={(e) =>
                      setCourseSkills(
                        courseSkills.map((x, j) =>
                          j === i ? { ...x, level: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  >
                    {[1, 2, 3, 4].map((l) => (
                      <option key={l} value={l}>
                        {t(`skills.levels.${l}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('remove')}
                  onClick={() => setCourseSkills(courseSkills.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCourseSkills([...courseSkills, { skillId: '', level: 2 }])}
            >
              <Plus aria-hidden />
              {t('catalog.addSkill')}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!ready || courseSkills.some((s) => !s.skillId) || save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
