'use client';

import {
  type PipelineStage,
  type RecruitmentSettings,
  STAGE_KINDS,
  type ScorecardCriterion,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useTenantMe } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { recruitmentApi, recruitmentKeys } from './api';

const move = <T,>(list: T[], i: number, d: -1 | 1) => {
  const next = [...list];
  const j = i + d;
  if (j < 0 || j >= next.length) return list;
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
};

function Editor({ settings }: { settings: RecruitmentSettings }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [stages, setStages] = useState<PipelineStage[]>(settings.stages);
  const [scorecard, setScorecard] = useState<ScorecardCriterion[]>(settings.scorecard);
  const [v, setV] = useState({
    retentionMonths: settings.retentionMonths,
    careersEnabled: settings.careersEnabled,
    notifyCandidates: settings.notifyCandidates,
    intro: { fr: '', en: '', ar: '', ...(settings.careersIntro ?? {}) } as Record<
      'fr' | 'en' | 'ar',
      string
    >,
  });
  const save = useMutation({
    mutationFn: () => {
      const intro = Object.fromEntries(Object.entries(v.intro).filter(([, x]) => x.trim()));
      return recruitmentApi.saveSettings({
        stages: stages.map((s) => ({
          ...s,
          labels: Object.fromEntries(Object.entries(s.labels).filter(([, x]) => x.trim())),
        })),
        scorecard: scorecard.map((c) => ({
          ...c,
          labels: Object.fromEntries(Object.entries(c.labels).filter(([, x]) => x.trim())),
        })),
        retentionMonths: v.retentionMonths,
        careersEnabled: v.careersEnabled,
        notifyCandidates: v.notifyCandidates,
        careersIntro: Object.keys(intro).length ? intro : null,
      });
    },
    onSuccess: (s) => {
      queryClient.setQueryData(recruitmentKeys.settings, s);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setStage = (i: number, patch: Partial<PipelineStage>) =>
    setStages(stages.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const setCriterion = (i: number, patch: Partial<ScorecardCriterion>) =>
    setScorecard(scorecard.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.careers')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={v.careersEnabled}
              onChange={(e) => setV({ ...v, careersEnabled: e.target.checked })}
            />
            {t('settings.careersEnabled')}
          </label>
          {settings.careersEnabled && (
            <Link
              href={`/careers/${me.tenant.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1 text-link underline-offset-2 hover:underline"
            >
              {t('settings.careersLink')}
              <ExternalLink aria-hidden className="size-3" />
            </Link>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {(['fr', 'en', 'ar'] as const).map((l) => (
              <Field key={l} id={`rs-intro-${l}`} label={t(`settings.intro.${l}`)}>
                <Textarea
                  id={`rs-intro-${l}`}
                  dir={l === 'ar' ? 'rtl' : 'ltr'}
                  maxLength={2000}
                  value={v.intro[l]}
                  onChange={(e) => setV({ ...v, intro: { ...v.intro, [l]: e.target.value } })}
                />
              </Field>
            ))}
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={v.notifyCandidates}
              onChange={(e) => setV({ ...v, notifyCandidates: e.target.checked })}
            />
            {t('settings.notifyCandidates')}
          </label>
          <Field
            id="rs-retention"
            label={t('settings.retention')}
            hint={t('settings.retentionHint')}
          >
            <Input
              id="rs-retention"
              type="number"
              min={1}
              max={60}
              className="w-32"
              value={v.retentionMonths}
              onChange={(e) => setV({ ...v, retentionMonths: Number(e.target.value) })}
            />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.stages')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">{t('settings.stagesHint')}</p>
          <ol className="space-y-2">
            {stages.map((s, i) => (
              <li key={i} className="grid items-end gap-2 sm:grid-cols-[8rem_1fr_1fr_10rem_auto]">
                <Field id={`rs-st-code-${i}`} label={t('settings.code')}>
                  <Input
                    id={`rs-st-code-${i}`}
                    maxLength={30}
                    value={s.code}
                    onChange={(e) => setStage(i, { code: e.target.value.toUpperCase() })}
                  />
                </Field>
                <Field id={`rs-st-fr-${i}`} label={t('settings.labelFr')}>
                  <Input
                    id={`rs-st-fr-${i}`}
                    maxLength={200}
                    value={s.labels['fr'] ?? ''}
                    onChange={(e) => setStage(i, { labels: { ...s.labels, fr: e.target.value } })}
                  />
                </Field>
                <Field id={`rs-st-en-${i}`} label={t('settings.labelEn')}>
                  <Input
                    id={`rs-st-en-${i}`}
                    maxLength={200}
                    value={s.labels['en'] ?? ''}
                    onChange={(e) => setStage(i, { labels: { ...s.labels, en: e.target.value } })}
                  />
                </Field>
                <Field id={`rs-st-kind-${i}`} label={t('settings.kind')}>
                  <Select
                    id={`rs-st-kind-${i}`}
                    value={s.kind}
                    onChange={(e) => setStage(i, { kind: e.target.value as PipelineStage['kind'] })}
                  >
                    {STAGE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`stageKind.${k}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('settings.up')}
                    onClick={() => setStages(move(stages, i, -1))}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('settings.down')}
                    onClick={() => setStages(move(stages, i, 1))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('settings.remove')}
                    onClick={() => setStages(stages.filter((_, n) => n !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setStages([
                ...stages.slice(0, -1),
                { code: '', kind: 'INTERVIEW', labels: { fr: '' } },
                ...stages.slice(-1),
              ])
            }
          >
            <Plus aria-hidden />
            {t('settings.addStage')}
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.scorecard')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ol className="space-y-2">
            {scorecard.map((c, i) => (
              <li key={i} className="grid items-end gap-2 sm:grid-cols-[8rem_1fr_1fr_auto]">
                <Field id={`rs-sc-key-${i}`} label={t('settings.key')}>
                  <Input
                    id={`rs-sc-key-${i}`}
                    maxLength={30}
                    value={c.key}
                    onChange={(e) => setCriterion(i, { key: e.target.value.toLowerCase() })}
                  />
                </Field>
                <Field id={`rs-sc-fr-${i}`} label={t('settings.labelFr')}>
                  <Input
                    id={`rs-sc-fr-${i}`}
                    maxLength={200}
                    value={c.labels['fr'] ?? ''}
                    onChange={(e) =>
                      setCriterion(i, { labels: { ...c.labels, fr: e.target.value } })
                    }
                  />
                </Field>
                <Field id={`rs-sc-en-${i}`} label={t('settings.labelEn')}>
                  <Input
                    id={`rs-sc-en-${i}`}
                    maxLength={200}
                    value={c.labels['en'] ?? ''}
                    onChange={(e) =>
                      setCriterion(i, { labels: { ...c.labels, en: e.target.value } })
                    }
                  />
                </Field>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('settings.remove')}
                  onClick={() => setScorecard(scorecard.filter((_, n) => n !== i))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setScorecard([...scorecard, { key: '', labels: { fr: '' } }])}
          >
            <Plus aria-hidden />
            {t('settings.addCriterion')}
          </Button>
          <p className="text-muted-foreground">{t('settings.copiedHint')}</p>
        </CardContent>
      </Card>
      <Button disabled={save.isPending} onClick={() => save.mutate()}>
        {tc('save')}
      </Button>
    </div>
  );
}

export function SettingsPanel() {
  const t = useTranslations('recruitment');
  const settings = useQuery({
    queryKey: recruitmentKeys.settings,
    queryFn: recruitmentApi.settings,
  });
  if (!settings.data) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  return <Editor settings={settings.data} />;
}
