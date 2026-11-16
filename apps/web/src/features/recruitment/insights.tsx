'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { recruitmentApi, recruitmentKeys } from './api';
import { StatusBadge } from './shared';

/** Mes entretiens (intervenant) : à venir et à évaluer */
export function MyInterviewsPanel() {
  const t = useTranslations('recruitment');
  const format = useFormatDate();
  const list = useQuery({
    queryKey: recruitmentKeys.interviews,
    queryFn: recruitmentApi.myInterviews,
  });
  const rows = list.data ?? [];
  if (list.isLoading) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  if (!rows.length)
    return <p className="text-sm text-muted-foreground">{t('interviews.mineEmpty')}</p>;
  return (
    <ul className="space-y-3">
      {rows.map((i) => (
        <li key={i.id}>
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-sm">
              <div>
                <p className="font-medium">
                  {i.candidateName} · {i.openingTitle}
                </p>
                <p className="text-muted-foreground">
                  {format.dateTime(i.scheduledAt)} · {i.durationMinutes} min
                  {i.location && ` · ${i.location}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge kind="interview" value={i.status} />
                {i.canEvaluate && <Badge tone="warning">{t('interviews.toEvaluate')}</Badge>}
                <Link
                  href={`/app/recruitment/applications/${i.applicationId}`}
                  className="text-link underline-offset-2 hover:underline"
                >
                  {t('open')}
                </Link>
              </div>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Indicateurs : volumes, sources, délai d'embauche, entonnoir du pipeline */
export function StatsPanel() {
  const t = useTranslations('recruitment');
  const label = useLabel();
  const [to, setTo] = useState(isoDay(new Date()));
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    return isoDay(d);
  });
  const stats = useQuery({
    queryKey: recruitmentKeys.stats({ from, to }),
    queryFn: () => recruitmentApi.stats({ from, to }),
  });
  const s = stats.data;
  const top = Math.max(1, ...(s?.funnel.map((f) => f.reached) ?? [1]));
  const kpis = s
    ? [
        ['openRequisitions', s.openRequisitions],
        ['publishedOpenings', s.publishedOpenings],
        ['applications', s.applications],
        ['hires', s.hires],
        ['rejected', s.rejected],
        [
          'averageDaysToHire',
          s.averageDaysToHire === null ? '—' : t('stats.days', { count: s.averageDaysToHire }),
        ],
      ]
    : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Field id="st-from" label={t('stats.from')}>
          <Input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field id="st-to" label={t('stats.to')}>
          <Input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {!s ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {kpis.map(([key, value]) => (
              <Card key={key}>
                <CardContent className="pt-4">
                  <dt className="text-xs text-muted-foreground">{t(`stats.${key}`)}</dt>
                  <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                </CardContent>
              </Card>
            ))}
          </dl>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('stats.funnel')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {s.funnel.map((f) => (
                    <li key={f.code} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-2">
                      <span className="truncate">{label(f.labels, f.code)}</span>
                      <span className="h-3 rounded bg-muted" aria-hidden>
                        <span
                          className="block h-3 rounded bg-primary"
                          style={{ width: `${(f.reached / top) * 100}%` }}
                        />
                      </span>
                      <span className="text-end tabular-nums">{f.reached}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('stats.bySource')}</CardTitle>
              </CardHeader>
              <CardContent>
                {Object.keys(s.bySource).length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('stats.none')}</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {Object.entries(s.bySource)
                      .sort((a, b) => b[1] - a[1])
                      .map(([source, n]) => (
                        <li key={source} className="flex justify-between">
                          <span>{t(`source.${source}`)}</span>
                          <span className="tabular-nums">{n}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
