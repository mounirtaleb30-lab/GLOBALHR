'use client';

import type { CompanySummary } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Info, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { CompanyDialog } from '@/features/organization/company-dialog';
import { PageHeader } from '@/features/shared/ui';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { iamApi, tenantKeys } from '../api';
import { useCan } from '../session';

/** Sociétés visibles selon le périmètre de l'utilisateur ; création pour les gestionnaires */
export function CompaniesPage() {
  const t = useTranslations('companies');
  const tc = useTranslations('common');
  const can = useCan();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const [creating, setCreating] = useState(false);
  const pagination = useCursorPagination('companies');
  const params = { cursor: pagination.cursor };
  const list = useQuery({
    queryKey: tenantKeys.companies(params),
    queryFn: () => iamApi.companies(params),
  });
  const columns = useMemo<ColumnDef<CompanySummary, unknown>[]>(
    () => [
      {
        header: t('code'),
        accessorKey: 'code',
        cell: ({ row }) => (
          <code dir="ltr" className="font-mono text-xs">
            {row.original.code}
          </code>
        ),
      },
      {
        header: t('legalName'),
        accessorKey: 'legalName',
        cell: ({ row }) => <span className="font-medium">{row.original.legalName}</span>,
      },
      { header: t('country'), accessorKey: 'countryCode' },
      { header: t('currency'), accessorKey: 'currencyCode' },
    ],
    [t],
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          can('organization.company:manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden />
              {t('create')}
            </Button>
          )
        }
      />
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t('scopeNotice')}
      </p>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        caption={t('title')}
        columns={columns}
        data={list.data?.data ?? []}
        loading={list.isPending}
        loadingLabel={tc('loading')}
        emptyLabel={t('empty')}
        onRowClick={(c) => router.push(`/app/companies/${c.id}`)}
        pagination={{
          hasPrevious: pagination.hasPrevious,
          hasNext: Boolean(list.data?.page.nextCursor),
          onPrevious: pagination.previous,
          onNext: () => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
      {creating && (
        <CompanyDialog
          open
          onClose={() => setCreating(false)}
          onSaved={(c) => router.push(`/app/companies/${c.id}`)}
        />
      )}
    </div>
  );
}
