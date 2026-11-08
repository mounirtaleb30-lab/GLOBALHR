'use client';

import { TENANT_STATUSES, type Tenant } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Input, Select } from '@/components/ui/form-controls';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { platformApi, platformKeys } from '../api';
import { useCanWrite } from '../session';
import { PageHeader, TenantStatusBadge, useFormatDate } from '../ui';

export function TenantsPage() {
  const t = useTranslations('tenants');
  const tc = useTranslations('common');
  const te = useTranslations('enums');
  const router = useRouter();
  const canWrite = useCanWrite();
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ q: '', status: '' });
  const pagination = useCursorPagination(JSON.stringify(filters));
  const params = {
    q: filters.q || undefined,
    status: filters.status || undefined,
    cursor: pagination.cursor,
  };
  const list = useQuery({
    queryKey: platformKeys.tenants(params),
    queryFn: () => platformApi.tenants(params),
  });

  const columns = useMemo<ColumnDef<Tenant, unknown>[]>(
    () => [
      {
        header: t('name'),
        accessorKey: 'name',
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name}</p>
            <p dir="ltr" className="font-mono text-xs text-muted-foreground">
              {row.original.slug}
            </p>
          </div>
        ),
      },
      { header: t('client'), accessorKey: 'clientName' },
      {
        header: t('environment'),
        accessorKey: 'environment',
        cell: ({ row }) => te(`environment.${row.original.environment}`),
      },
      {
        header: tc('status'),
        accessorKey: 'status',
        cell: ({ row }) => <TenantStatusBadge status={row.original.status} />,
      },
      {
        header: tc('createdAt'),
        accessorKey: 'createdAt',
        cell: ({ row }) => format.date(row.original.createdAt),
      },
    ],
    [t, tc, te, format],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          canWrite && (
            <Link
              href="/platform/tenants/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              <Plus aria-hidden className="size-4" />
              {t('new')}
            </Link>
          )
        }
      />
      <form
        role="search"
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters((f) => ({ ...f, q: search.trim() }));
        }}
      >
        <Input
          aria-label={tc('search')}
          placeholder={t('searchPlaceholder')}
          className="max-w-xs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          aria-label={tc('status')}
          className="w-auto"
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
        >
          <option value="">{tc('all')}</option>
          {TENANT_STATUSES.filter((s) => s !== 'PROVISIONING').map((s) => (
            <option key={s} value={s}>
              {te(`tenantStatus.${s}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="outline">
          <Search aria-hidden />
          {tc('search')}
        </Button>
      </form>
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
        onRowClick={(row) => router.push(`/platform/tenants/${row.id}`)}
        pagination={{
          hasPrevious: pagination.hasPrevious,
          hasNext: Boolean(list.data?.page.nextCursor),
          onPrevious: pagination.previous,
          onNext: () => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
    </div>
  );
}
