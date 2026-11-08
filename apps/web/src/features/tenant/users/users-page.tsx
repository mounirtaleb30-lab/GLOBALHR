'use client';

import {
  type InvitationIssued,
  SUPPORTED_LOCALES,
  USER_STATUSES,
  type UserSummary,
  inviteUserSchema,
} from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Search, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { InvitationDialog } from '@/features/shared/invitation-dialog';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { iamApi, tenantKeys } from '../api';
import { useCan } from '../session';
import { UserStatusBadge } from '../ui';

function InviteDialog({ onIssued }: { onIssued: (i: InvitationIssued) => void }) {
  const t = useTranslations('users');
  const tc = useTranslations('common');
  const tl = useTranslations('locale');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(inviteUserSchema),
    defaultValues: {
      email: '',
      displayName: '',
      locale: undefined as (typeof SUPPORTED_LOCALES)[number] | undefined,
    },
  });
  const invite = useMutation({
    mutationFn: iamApi.invite,
    onSuccess: (issued) => {
      setOpen(false);
      form.reset();
      onIssued(issued);
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'users'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden />
          {t('invite')}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t('inviteTitle')}
        description={t('inviteIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => invite.mutate(v))}
        >
          <Field
            id="u-email"
            label={t('email')}
            error={form.formState.errors.email ? tc('invalidValue') : undefined}
          >
            <Input id="u-email" type="email" dir="ltr" {...form.register('email')} />
          </Field>
          <Field
            id="u-name"
            label={t('name')}
            error={form.formState.errors.displayName ? tc('invalidValue') : undefined}
          >
            <Input id="u-name" {...form.register('displayName')} />
          </Field>
          <Field id="u-locale" label={t('locale')} hint={t('localeHint')}>
            <Select
              id="u-locale"
              {...form.register('locale', { setValueAs: (v: string) => v || undefined })}
            >
              <option value="">{t('localeDefault')}</option>
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {tl(l)}
                </option>
              ))}
            </Select>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={invite.isPending}>
              {t('invite')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function UsersPage() {
  const t = useTranslations('users');
  const tc = useTranslations('common');
  const te = useTranslations('enums.userStatus');
  const router = useRouter();
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ q: '', status: '' });
  const [issued, setIssued] = useState<InvitationIssued | null>(null);
  const pagination = useCursorPagination(JSON.stringify(filters));
  const params = {
    q: filters.q || undefined,
    status: filters.status || undefined,
    cursor: pagination.cursor,
  };
  const list = useQuery({
    queryKey: tenantKeys.users(params),
    queryFn: () => iamApi.users(params),
  });

  const columns = useMemo<ColumnDef<UserSummary, unknown>[]>(
    () => [
      {
        header: t('name'),
        accessorKey: 'displayName',
        cell: ({ row }) => (
          <div className="leading-tight">
            <p className="font-medium">{row.original.displayName}</p>
            <p dir="ltr" className="text-xs text-muted-foreground">
              {row.original.email}
            </p>
          </div>
        ),
      },
      {
        header: t('roles'),
        accessorKey: 'roles',
        cell: ({ row }) =>
          row.original.roles.length
            ? row.original.roles.map((r) => label(r.labels, r.code)).join(', ')
            : tc('none'),
      },
      {
        header: tc('status'),
        accessorKey: 'status',
        cell: ({ row }) => <UserStatusBadge status={row.original.status} />,
      },
      {
        header: t('mfa'),
        accessorKey: 'mfaEnabled',
        cell: ({ row }) => (row.original.mfaEnabled ? t('mfaOn') : t('mfaOff')),
      },
      {
        header: t('lastLogin'),
        accessorKey: 'lastLoginAt',
        cell: ({ row }) => format.dateTime(row.original.lastLoginAt),
      },
    ],
    [t, tc, label, format],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={can('iam.user:invite') && <InviteDialog onIssued={setIssued} />}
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
          {USER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {te(s)}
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
        onRowClick={(u) => router.push(`/app/users/${u.id}`)}
        pagination={{
          hasPrevious: pagination.hasPrevious,
          hasNext: Boolean(list.data?.page.nextCursor),
          onPrevious: pagination.previous,
          onNext: () => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
      <InvitationDialog invitation={issued} onClose={() => setIssued(null)} />
    </div>
  );
}
