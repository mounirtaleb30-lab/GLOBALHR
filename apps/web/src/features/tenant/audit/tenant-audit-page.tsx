'use client';

import { AUDIT_OUTCOMES, type TenantAuditEntry } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Filter } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { iamApi, tenantKeys } from '../api';
import { AuditIntegrityCard } from './audit-integrity-card';

const OUTCOME_TONE = { SUCCESS: 'success', DENIED: 'warning', FAILURE: 'destructive' } as const;

/** Journal d'audit du tenant (append-only) */
export function TenantAuditPage() {
  const t = useTranslations('audit');
  const tt = useTranslations('tenantAudit');
  const tc = useTranslations('common');
  const te = useTranslations('enums.outcome');
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const [draft, setDraft] = useState({ action: '', outcome: '', from: '', to: '' });
  const [filters, setFilters] = useState(draft);
  const [selected, setSelected] = useState<TenantAuditEntry | null>(null);
  const pagination = useCursorPagination(JSON.stringify(filters));
  const params = {
    action: filters.action || undefined,
    outcome: filters.outcome || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    cursor: pagination.cursor,
  };
  const list = useQuery({
    queryKey: tenantKeys.audit(params),
    queryFn: () => iamApi.audit(params),
  });

  const columns = useMemo<ColumnDef<TenantAuditEntry, unknown>[]>(
    () => [
      {
        header: t('date'),
        accessorKey: 'occurredAt',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{format.dateTime(row.original.occurredAt)}</span>
        ),
      },
      {
        header: t('actor'),
        accessorKey: 'actorEmail',
        // Les interventions de l'éditeur n'exposent pas l'identité de l'intervenant
        cell: ({ row }) =>
          row.original.actorType === 'USER'
            ? (row.original.actorEmail ?? tc('none'))
            : tt(`actor_${row.original.actorType}`),
      },
      {
        header: t('action'),
        accessorKey: 'action',
        cell: ({ row }) => (
          <code dir="ltr" className="font-mono text-xs">
            {row.original.action}
          </code>
        ),
      },
      {
        header: t('outcome'),
        accessorKey: 'outcome',
        cell: ({ row }) => (
          <Badge tone={OUTCOME_TONE[row.original.outcome]}>{te(row.original.outcome)}</Badge>
        ),
      },
      {
        header: t('ip'),
        accessorKey: 'ip',
        cell: ({ row }) => <span dir="ltr">{row.original.ip ?? tc('none')}</span>,
      },
    ],
    [t, tt, tc, te, format],
  );

  return (
    <div className="space-y-6">
      <PageHeader title={tt('title')} subtitle={tt('subtitle')} />
      <AuditIntegrityCard />
      <form
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-5 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters(draft);
        }}
      >
        <Field id="f-action" label={t('action')}>
          <Input
            id="f-action"
            dir="ltr"
            placeholder={tt('actionPlaceholder')}
            value={draft.action}
            onChange={(e) => setDraft({ ...draft, action: e.target.value.trim() })}
          />
        </Field>
        <Field id="f-outcome" label={t('outcome')}>
          <Select
            id="f-outcome"
            value={draft.outcome}
            onChange={(e) => setDraft({ ...draft, outcome: e.target.value })}
          >
            <option value="">{tc('all')}</option>
            {AUDIT_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {te(o)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="f-from" label={t('from')}>
          <Input
            id="f-from"
            type="date"
            value={draft.from}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
        </Field>
        <Field id="f-to" label={t('to')}>
          <Input
            id="f-to"
            type="date"
            value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
          />
        </Field>
        <Button type="submit" variant="outline">
          <Filter aria-hidden />
          {t('apply')}
        </Button>
      </form>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        caption={tt('title')}
        columns={columns}
        data={list.data?.data ?? []}
        loading={list.isPending}
        loadingLabel={tc('loading')}
        emptyLabel={t('empty')}
        onRowClick={setSelected}
        pagination={{
          hasPrevious: pagination.hasPrevious,
          hasNext: Boolean(list.data?.page.nextCursor),
          onPrevious: pagination.previous,
          onNext: () => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        {selected && (
          <DialogContent
            title={t('details')}
            description={selected.action}
            closeLabel={tc('close')}
            className="max-w-2xl"
          >
            <p dir="ltr" className="text-xs text-muted-foreground">
              {selected.entityType
                ? `${selected.entityType}:${selected.entityId ?? ''}`
                : tc('none')}
            </p>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              {(['beforeData', 'afterData'] as const).map((k) => (
                <div key={k} className="space-y-1">
                  <p className="font-medium">{k === 'beforeData' ? t('before') : t('after')}</p>
                  <pre
                    dir="ltr"
                    className="max-h-72 overflow-auto rounded-md border bg-muted/50 p-3 text-xs"
                  >
                    {selected[k] === null ? tc('none') : JSON.stringify(selected[k], null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
