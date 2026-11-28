'use client';

import type { ReviewSummary } from '@ghr/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/ui/data-table';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useRouter } from '@/i18n/navigation';

export const REVIEW_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'destructive'> = {
  OBJECTIVES_SETTING: 'warning',
  OBJECTIVES_VALIDATION: 'warning',
  OBJECTIVES_VALIDATED: 'neutral',
  SELF_ASSESSMENT: 'warning',
  MANAGER_REVIEW: 'warning',
  HR_REVIEW: 'warning',
  SIGNATURE: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
};

export function ReviewsTable({
  rows,
  loading,
  caption,
}: {
  rows: ReviewSummary[];
  loading: boolean;
  caption: string;
}) {
  const t = useTranslations('performance');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const router = useRouter();
  const columns: ColumnDef<ReviewSummary, unknown>[] = [
    {
      header: t('reviews.employee'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-medium">{row.original.employeeName}</span>
          <span className="block text-xs text-muted-foreground">{row.original.companyName}</span>
        </span>
      ),
    },
    {
      header: t('reviews.campaign'),
      cell: ({ row }) => `${label(row.original.campaignLabels)} (${row.original.year})`,
    },
    {
      header: t('reviews.evaluator'),
      cell: ({ row }) => row.original.evaluatorName ?? t('reviews.noEvaluator'),
    },
    { header: t('reviews.due'), cell: ({ row }) => format.date(row.original.dueDate) },
    {
      header: tc('status'),
      cell: ({ row }) => (
        <Badge tone={REVIEW_TONE[row.original.status] ?? 'neutral'}>
          {t(`status.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      header: t('reviews.rating'),
      cell: ({ row }) =>
        row.original.overallRating ? t(`ratings.${row.original.overallRating}`) : '—',
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      loading={loading}
      loadingLabel={tc('loading')}
      emptyLabel={t('reviews.empty')}
      caption={caption}
      onRowClick={(r) => router.push(`/app/performance/reviews/${r.id}`)}
    />
  );
}
