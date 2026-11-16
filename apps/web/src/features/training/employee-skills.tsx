'use client';

import type { EmployeeSkill } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';

/**
 * Compétences d'un collaborateur (fiche) : niveau retenu et ses origines — auto-déclaré,
 * évalué (manager, RH), acquis en formation. Évaluer : `skill.employee:assess` sur la personne
 * (pour soi-même : auto-déclaration).
 */
export function EmployeeSkillsCard({ employeeId, self }: { employeeId: string; self: boolean }) {
  const t = useTranslations('training');
  const label = useLabel();
  const format = useFormatDate();
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: trainingKeys.employeeSkills(employeeId),
    queryFn: () => trainingApi.employeeSkills(employeeId),
  });
  const [open, setOpen] = useState(false);
  const own = self ? 'SELF' : 'ASSESSED';
  const remove = useMutation({
    mutationFn: (skillId: string) => trainingApi.removeSkill(employeeId, skillId, own),
    onSuccess: (data) => queryClient.setQueryData(trainingKeys.employeeSkills(employeeId), data),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const assess = can('skill.employee:assess');
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('skills.title')}</CardTitle>
        {assess && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {self ? t('skills.declare') : t('skills.assess')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {(list.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('skills.empty')}</p>
        ) : (
          <ul className="divide-y">
            {list.data!.map((s: EmployeeSkill) => (
              <li key={s.skillId} className="space-y-1 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {label(s.skillLabels)}{' '}
                    <span className="text-muted-foreground">· {label(s.categoryLabels)}</span>
                  </p>
                  <Badge tone="success">{t(`skills.levels.${s.level}`)}</Badge>
                </div>
                <ul className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                  {s.sources.map((src) => (
                    <li
                      key={src.source}
                      className="flex items-center gap-1 rounded-md border px-2 py-0.5"
                    >
                      {t(`skills.source.${src.source}`)} : {t(`skills.levels.${src.level}`)} ·{' '}
                      {format.date(src.assessedOn)}
                      {src.assessedBy ? ` · ${src.assessedBy}` : ''}
                      {assess && src.source === own && (
                        <button
                          type="button"
                          className="ms-1 text-muted-foreground hover:text-destructive"
                          aria-label={t('remove')}
                          onClick={() => remove.mutate(s.skillId)}
                        >
                          <Trash2 aria-hidden className="size-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {open && <AssessDialog employeeId={employeeId} self={self} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function AssessDialog({
  employeeId,
  self,
  onClose,
}: {
  employeeId: string;
  self: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const skills = useQuery({ queryKey: trainingKeys.skills, queryFn: trainingApi.skills });
  const [d, setD] = useState({ skillId: '', level: 2, comment: '' });
  const save = useMutation({
    mutationFn: () => trainingApi.assessSkill(employeeId, { ...d, comment: d.comment || null }),
    onSuccess: (data) => {
      queryClient.setQueryData(trainingKeys.employeeSkills(employeeId), data);
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={self ? t('skills.declare') : t('skills.assess')}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <Field id="assess-skill" label={t('catalog.skill')}>
            <Select
              id="assess-skill"
              value={d.skillId}
              onChange={(e) => setD({ ...d, skillId: e.target.value })}
            >
              <option value="">{t('picker.choose')}</option>
              {(skills.data ?? [])
                .filter((s) => s.isActive)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s.labels)}
                  </option>
                ))}
            </Select>
          </Field>
          <Field id="assess-level" label={t('skills.level')}>
            <Select
              id="assess-level"
              value={d.level}
              onChange={(e) => setD({ ...d, level: Number(e.target.value) })}
            >
              {[1, 2, 3, 4].map((l) => (
                <option key={l} value={l}>
                  {t(`skills.levels.${l}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="assess-comment" label={t('skills.comment')}>
            <Input
              id="assess-comment"
              maxLength={500}
              value={d.comment}
              onChange={(e) => setD({ ...d, comment: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!d.skillId || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
