'use client';

import type { Client } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Input, Select } from '@/components/ui/form-controls';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { platformApi, platformKeys } from '../api';
import { useCanWrite } from '../session';
import { ActiveBadge, PageHeader, useFormatDate } from '../ui';
import { ClientFormDialog } from './client-form-dialog';

export function ClientsPage() {
  const t = useTranslations('clients');
  const tc = useTranslations('common');
  const te = useTranslations('enums.clientStatus');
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
    queryKey: platformKeys.clients(params),
    queryFn: () => platformApi.clients(params),
  });

  const columns = useMemo<ColumnDef<Client, unknown>[]>(
    () => [
      {
        header: t('name'),
        accessorKey: 'name',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      { header: t('legalName'), accessorKey: 'legalName' },
      { header: t('country'), accessorKey: 'countryCode' },
      { header: t('tenants'), accessorKey: 'tenantCount' },
      {
        header: tc('status'),
        accessorKey: 'status',
        cell: ({ row }) => (
          <ActiveBadge active={row.original.status === 'ACTIVE'} label={te(row.original.status)} />
        ),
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
            <ClientFormDialog
              trigger={
                <Button>
                  <Plus aria-hidden />
                  {t('new')}
                </Button>
              }
              onSaved={(c) => router.push(`/platform/clients/${c.id}`)}
            />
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
          <option value="ACTIVE">{te('ACTIVE')}</option>
          <option value="INACTIVE">{te('INACTIVE')}</option>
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
        onRowClick={(c) => router.push(`/platform/clients/${c.id}`)}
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
