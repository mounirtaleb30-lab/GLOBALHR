'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { talentApi, talentKeys } from './api';
import { WishSummary } from './me';
import { BoxBadge, RiskBadge } from './shared';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">{children}</CardContent>
    </Card>
  );
}

/** Vue 360° du collaborateur : parcours, compétences, entretiens, formations, talents */
export function TalentProfilePage({ employeeId }: { employeeId: string }) {
  const t = useTranslations('talent');
  const tp = useTranslations('performance');
  const label = useLabel();
  const format = useFormatDate();
  const profile = useQuery({
    queryKey: talentKeys.profile(employeeId),
    queryFn: () => talentApi.profile(employeeId),
  });
  const p = profile.data;
  if (!p) return null;
  const empty = <p className="text-muted-foreground">—</p>;
  return (
    <div className="space-y-6">
      <Link
        href={`/app/employees/${employeeId}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('profile.back')}
      </Link>
      <PageHeader
        title={t('profile.title', { name: p.employee.displayName })}
        subtitle={p.employee.employments
          .map(
            (e) =>
              `${e.companyCode} · ${e.employeeNumber} · ${t('profile.since', { date: format.date(e.hireDate) })}`,
          )
          .join(' — ')}
      />
      {p.talent ? (
        <Section title={t('profile.talent')}>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock aria-hidden className="size-3.5" />
            {t('profile.confidential')}
          </p>
          {p.talent.current ? (
            <div className="flex flex-wrap items-center gap-2">
              <BoxBadge box={p.talent.current.box} />
              <RiskBadge risk={p.talent.current.flightRisk} kind="flight" />
              <RiskBadge risk={p.talent.current.departureImpact} kind="impact" />
              <span className="text-muted-foreground">
                {p.talent.current.sessionName} ({p.talent.current.year})
              </span>
            </div>
          ) : (
            <p className="text-muted-foreground">{t('noPlacement')}</p>
          )}
          {p.talent.history.length > 1 && (
            <ul className="space-y-1">
              {p.talent.history.slice(1).map((h, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">
                    {h.sessionName} ({h.year})
                  </span>
                  <BoxBadge box={h.box} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-1.5">
            {p.talent.positions.map((x) => (
              <Badge key={x.id} tone={x.isKey ? 'warning' : 'neutral'}>
                {t('profile.holds', { position: label(x.labels) })}
              </Badge>
            ))}
            {p.talent.successorFor.map((x) => (
              <Badge key={x.id}>
                {t('profile.successorFor', {
                  position: label(x.labels),
                  readiness: t(`readiness.${x.readiness}`),
                })}
              </Badge>
            ))}
            {p.talent.pools.map((x) => (
              <Badge key={x.id} tone="success">
                {label(x.labels)}
              </Badge>
            ))}
          </div>
        </Section>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t('profile.career')}>
          {p.career.length === 0 && empty}
          <ol className="space-y-1.5">
            {p.career.map((c, i) => (
              <li key={i}>
                <span className="font-medium">
                  {label(c.jobLabels ?? undefined) || t('profile.noJob')}
                  {c.orgUnitLabels && ` · ${label(c.orgUnitLabels)}`}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {c.companyCode} · {format.date(c.from)} →{' '}
                  {c.to ? format.date(c.to) : t('profile.today')}
                </span>
              </li>
            ))}
          </ol>
        </Section>
        <Section title={t('profile.reviews')}>
          {p.reviews.length === 0 && empty}
          <ul className="space-y-1.5">
            {p.reviews.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {r.campaignName} ({r.year})
                </span>
                <span className="text-muted-foreground">
                  {r.overallRating ? tp(`ratings.${r.overallRating}`) : tp(`status.${r.status}`)}
                  {r.objectivesScore !== null &&
                    ` · ${t('profile.objectives', { score: r.objectivesScore })}`}
                </span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('profile.skills')}>
          {!p.skills?.length && empty}
          <ul className="flex flex-wrap gap-1.5">
            {(p.skills ?? []).map((s) => (
              <li key={s.skillId}>
                <Badge>
                  {label(s.labels)} · {s.level}/4
                </Badge>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('profile.trainings')}>
          {p.trainings.length === 0 && empty}
          <ul className="space-y-1">
            {p.trainings.map((x) => (
              <li key={x.sessionId} className="flex justify-between gap-2">
                <span>{x.title}</span>
                <span className="text-muted-foreground">{format.date(x.endDate)}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('profile.mobility')}>
          {p.mobility.length === 0 && empty}
          <ul className="divide-y">
            {p.mobility.map((w) => (
              <li key={w.id} className="py-2">
                <WishSummary wish={w} />
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('profile.feedback')}>
          {p.feedback.length === 0 && empty}
          <ul className="space-y-1.5">
            {p.feedback.map((f) => (
              <li key={f.requestId} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {label(f.template.labels)} · {t(`feedbackStatus.${f.status}`)}
                  {f.closedAt && ` · ${format.date(f.closedAt)}`}
                </span>
                {f.canSeeResults ? (
                  <Link
                    href={`/app/talent/feedback/${f.requestId}`}
                    className="text-link underline-offset-4 hover:underline"
                  >
                    {t('feedback.seeResults')}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">
                    {t('feedback.answers', { count: f.submitted })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      </div>
      {!p.talent && <PlacementSummaryNote />}
    </div>
  );
}

function PlacementSummaryNote() {
  const t = useTranslations('talent');
  return <p className="text-xs text-muted-foreground">{t('profile.selfNote')}</p>;
}
