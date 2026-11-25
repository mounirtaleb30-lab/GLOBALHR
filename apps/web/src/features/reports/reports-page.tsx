'use client';

import {
  REPORT_TEMPLATES,
  REPORT_TEMPLATE_CODES,
  type Report,
  type ReportTemplateCode,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Lock, Plus, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { inkOn, tint } from '@/features/analytics/theme';
import { PageHeader } from '@/features/shared/ui';
import { Link, useRouter } from '@/i18n/navigation';
import { ApiError } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { DATASET_STYLE, reportKeys, reportsApi } from './api';

const domainOf = {
  EMPLOYEES: 'WORKFORCE',
  ABSENCES: 'ABSENCE',
  LEAVE_BALANCES: 'ABSENCE',
  OVERTIME: 'TIME',
  PAYROLL: 'PAYROLL',
  TRAINING: 'TRAINING',
  REVIEWS: 'PERFORMANCE',
  TALENT: 'TALENT',
  APPLICATIONS: 'RECRUITMENT',
} as const;

function ReportCard({ report }: { report: Report }) {
  const t = useTranslations('reports');
  const { color, icon: Icon } = DATASET_STYLE[report.definition.dataset];
  return (
    <Link
      href={`/app/reports/${report.id}`}
      className="group flex flex-col gap-3 rounded-2xl border p-4 transition-shadow hover:shadow-[0_10px_30px_-16px_var(--c)] focus-visible:outline-2 focus-visible:outline-[var(--c)]"
      style={
        {
          '--c': color,
          background: `linear-gradient(160deg, ${tint(color, 10)}, var(--color-card) 60%)`,
        } as React.CSSProperties
      }
    >
      <div className="flex items-start gap-3">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-xl"
          style={{ background: color, color: inkOn(domainOf[report.definition.dataset]) }}
        >
          <Icon className="size-[1.1rem]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-foreground">{report.name}</span>
          <span className="block text-xs text-muted-foreground">
            {t(`datasets.${report.definition.dataset}`)} · {t(`modes.${report.definition.mode}`)}
          </span>
        </span>
      </div>
      {report.description && (
        <p className="line-clamp-2 text-sm text-muted-foreground">{report.description}</p>
      )}
      <div className="mt-auto flex flex-wrap gap-1.5">
        {!report.isOwner && (
          <Badge tone="neutral">{t('sharedBy', { name: report.owner.name })}</Badge>
        )}
        {report.isOwner && report.sharedRoles.length > 0 && (
          <Badge tone="brand">
            <Share2 className="size-3" aria-hidden />
            {t('sharedCount', { count: report.sharedRoles.length })}
          </Badge>
        )}
        {report.schedule?.isActive && (
          <Badge tone="success">
            <CalendarClock className="size-3" aria-hidden />
            {t(`frequencies.${report.schedule.frequency}`)}
          </Badge>
        )}
        {report.sensitivity !== 'C1' && (
          <Badge tone="warning">
            <Lock className="size-3" aria-hidden />
            {t(`sensitivity.${report.sensitivity}`)}
          </Badge>
        )}
      </div>
    </Link>
  );
}

export function ReportsPage() {
  const t = useTranslations('reports');
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const catalog = useQuery({ queryKey: reportKeys.catalog, queryFn: reportsApi.catalog });
  const reports = useQuery({ queryKey: reportKeys.list, queryFn: reportsApi.list });
  const [using, setUsing] = useState<ReportTemplateCode | null>(null);
  const available = new Set(catalog.data?.datasets.map((d) => d.code) ?? []);
  const useTemplate = useMutation({
    mutationFn: async (code: ReportTemplateCode) => {
      const base = t(`templates.${code}.name`);
      for (let n = 1; n < 10; n++) {
        try {
          return await reportsApi.save(null, {
            name: n === 1 ? base : `${base} (${n})`,
            description: t(`templates.${code}.description`),
            definition: REPORT_TEMPLATES[code],
            templateCode: code,
          });
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 409) throw e;
        }
      }
      throw new Error('name');
    },
    onMutate: (code) => setUsing(code),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all });
      router.push(`/app/reports/${r.id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setUsing(null),
  });
  const mine = reports.data ?? [];
  const canDesign = !!catalog.data?.canDesign;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          canDesign ? (
            <Button onClick={() => router.push('/app/reports/new')}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          ) : undefined
        }
      />
      <Tabs defaultValue="mine">
        <TabsList>
          <TabsTrigger value="mine">{t('tabs.mine')}</TabsTrigger>
          {canDesign && <TabsTrigger value="library">{t('tabs.library')}</TabsTrigger>}
        </TabsList>
        <TabsContent value="mine" className="pt-4">
          {reports.isPending ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-32 animate-pulse rounded-2xl bg-muted/50" />
              ))}
            </div>
          ) : mine.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {mine.map((r) => (
                <ReportCard key={r.id} report={r} />
              ))}
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              {canDesign ? t('emptyDesigner') : t('emptyViewer')}
            </p>
          )}
        </TabsContent>
        {canDesign && (
          <TabsContent value="library" className="pt-4">
            <p className="mb-4 text-sm text-muted-foreground">{t('libraryIntro')}</p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {REPORT_TEMPLATE_CODES.filter((c) => available.has(REPORT_TEMPLATES[c].dataset)).map(
                (code) => {
                  const d = REPORT_TEMPLATES[code];
                  const { color, icon: Icon } = DATASET_STYLE[d.dataset];
                  return (
                    <article
                      key={code}
                      className="flex flex-col gap-3 rounded-2xl border bg-card p-4"
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className="grid size-9 shrink-0 place-items-center rounded-xl"
                          style={{ background: tint(color, 18), color }}
                        >
                          <Icon className="size-[1.1rem]" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold text-foreground">
                            {t(`templates.${code}.name`)}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t(`datasets.${d.dataset}`)} · {t(`modes.${d.mode}`)}
                          </span>
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {t(`templates.${code}.description`)}
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-auto self-start"
                        disabled={useTemplate.isPending}
                        onClick={() => useTemplate.mutate(code)}
                      >
                        {using === code ? t('creating') : t('useTemplate')}
                      </Button>
                    </article>
                  );
                },
              )}
            </div>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
