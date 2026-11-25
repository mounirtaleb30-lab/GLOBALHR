'use client';

import {
  type FieldError,
  IMPORT_COLUMN_GROUPS,
  IMPORT_FAMILIES,
  IMPORT_KIND_PERMISSIONS,
  type ImportColumn,
  type ImportJobDto,
  type ImportKind,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Download, FileUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { ApiError } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { ACTIVE_STATUSES, importApi, importKeys, saveAs, templateCsv } from './api';

export const STATUS_TONE = {
  SIMULATING: 'warning',
  SIMULATED: 'neutral',
  QUEUED: 'warning',
  RUNNING: 'warning',
  COMPLETED: 'success',
  COMPLETED_WITH_ERRORS: 'destructive',
  CANCELLED: 'neutral',
  FAILED: 'destructive',
} as const;

/** Dépôt : type, modèle, guide des colonnes, fichier */
function NewImportCard() {
  const t = useTranslations('imports');
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const can = useCan();
  const label = useLabel();
  // Types permis par les droits (famille RH, famille formation) ; ?kind= présélectionne
  const families = IMPORT_FAMILIES.map((f) => ({
    ...f,
    kinds: f.kinds.filter((k) => can(IMPORT_KIND_PERMISSIONS[k])),
  })).filter((f) => f.kinds.length);
  const allowed = families.flatMap((f) => f.kinds);
  const requested = useSearchParams().get('kind') as ImportKind | null;
  const [kind, setKind] = useState<ImportKind>(
    requested && allowed.includes(requested) ? requested : (allowed[0] ?? 'EMPLOYEES'),
  );
  const columns = useQuery({
    queryKey: importKeys.columns(kind),
    queryFn: () => importApi.columns(kind),
    enabled: allowed.includes(kind),
  });
  const describe = (c: ImportColumn) =>
    c.labels
      ? label(c.labels)
      : t.has(`columnsByKind.${kind}.${c.key}`)
        ? t(`columnsByKind.${kind}.${c.key}`)
        : t(`columns.${c.key}`);
  const grouped = IMPORT_COLUMN_GROUPS.map((g) => ({
    group: g,
    columns: (columns.data ?? []).filter((c) => c.group === g),
  })).filter((g) => g.columns.length);
  const ungrouped = (columns.data ?? []).filter((c) => !c.group);
  const [file, setFile] = useState<File | null>(null);
  const [fileErrors, setFileErrors] = useState<FieldError[]>([]);
  const create = useMutation({
    mutationFn: () => importApi.create(kind, file!),
    onMutate: () => setFileErrors([]),
    onSuccess: (job) => {
      toast.success(t('created'));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'imports'] });
      router.push(`/app/imports/${job.id}`);
    },
    onError: (e) => {
      // Fichier inexploitable : détail par colonne (manquante, inconnue, en double…)
      if (e instanceof ApiError && e.code === 'IMPORT_FILE_INVALID') setFileErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    },
  });
  return (
    <Card role="region" aria-label={t('newTitle')}>
      <CardHeader>
        <CardTitle>{t('newTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs">{t('newIntro')}</p>
        {t.has(`kindHints.${kind}`) && (
          <p className="rounded-lg border border-primary/20 bg-primary-soft px-3 py-2 text-xs">
            {t(`kindHints.${kind}`)}
          </p>
        )}
        <form
          noValidate
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (file) create.mutate();
          }}
        >
          <Field id="import-kind" label={t('kind')}>
            <Select
              id="import-kind"
              className="w-auto"
              value={kind}
              onChange={(e) => setKind(e.target.value as ImportKind)}
            >
              {families.map((f) => (
                <optgroup key={f.code} label={t(`families.${f.code}`)}>
                  {f.kinds.map((k) => (
                    <option key={k} value={k}>
                      {t(`kinds.${k}`)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={!columns.data}
            onClick={() =>
              columns.data && saveAs(templateCsv(columns.data), `modele-${kind.toLowerCase()}.csv`)
            }
          >
            <Download aria-hidden />
            {t('template')}
          </Button>
          <Field id="import-file" label={t('file')} hint={t('fileHint')}>
            <Input
              id="import-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <Button type="submit" disabled={!file || create.isPending}>
            <FileUp aria-hidden />
            {create.isPending ? t('uploading') : t('upload')}
          </Button>
        </form>
        {fileErrors.length > 0 && (
          <ul role="alert" className="space-y-0.5 text-sm text-destructive">
            {fileErrors.map((e, i) => (
              <li key={i}>
                {e.path !== 'file' && (
                  <code dir="ltr" className="me-1 font-mono">
                    {e.path}
                  </code>
                )}
                {t.has(`fileErrors.${e.code}`) ? t(`fileErrors.${e.code}`) : e.message}
              </li>
            ))}
          </ul>
        )}
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {t('columnsGuide', { kind: t(`kinds.${kind}`) })}
          </summary>
          {ungrouped.length > 0 && <ColumnList columns={ungrouped} describe={describe} />}
          {grouped.map((g) => (
            <div key={g.group} className="mt-3">
              <p className="text-xs font-semibold">{t(`groups.${g.group}`)}</p>
              <ColumnList columns={g.columns} describe={describe} />
            </div>
          ))}
          <p className="mt-2 text-xs">{t('formats')}</p>
        </details>
      </CardContent>
    </Card>
  );
}

function ColumnList({
  columns,
  describe,
}: {
  columns: ImportColumn[];
  describe: (c: ImportColumn) => string;
}) {
  const t = useTranslations('imports');
  return (
    <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
      {columns.map((c) => (
        <li key={c.key}>
          <code dir="ltr" className="font-mono text-foreground">
            {c.key}
          </code>
          {c.required && (
            <Badge tone="warning" className="ms-1">
              {t('required')}
            </Badge>
          )}
          {' — '}
          {describe(c)}
        </li>
      ))}
    </ul>
  );
}

export function ImportsPage() {
  const t = useTranslations('imports');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const pagination = useCursorPagination('imports');
  const list = useQuery({
    queryKey: importKeys.list(pagination.cursor),
    queryFn: () => importApi.list(pagination.cursor),
    refetchInterval: (q) =>
      q.state.data?.data.some((j) => (ACTIVE_STATUSES as readonly string[]).includes(j.status))
        ? 2000
        : false,
  });
  const columns = useMemo<ColumnDef<ImportJobDto, unknown>[]>(
    () => [
      {
        header: t('columnsTable.date'),
        cell: ({ row }) => format.dateTime(row.original.createdAt),
      },
      { header: t('columnsTable.kind'), cell: ({ row }) => t(`kinds.${row.original.kind}`) },
      {
        header: t('columnsTable.file'),
        cell: ({ row }) => <span dir="auto">{row.original.fileName}</span>,
      },
      {
        header: t('columnsTable.status'),
        cell: ({ row }) => (
          <Badge tone={STATUS_TONE[row.original.status]}>
            {t(`status.${row.original.status}`)}
          </Badge>
        ),
      },
      {
        header: t('columnsTable.rows'),
        cell: ({ row }) => {
          const c = row.original.counts;
          return t('countsShort', {
            total: row.original.totalRows,
            ok: c.VALID + c.APPLIED,
            ko: c.INVALID + c.FAILED,
          });
        },
      },
      { header: t('columnsTable.author'), cell: ({ row }) => row.original.createdBy ?? tc('none') },
    ],
    [t, tc, format],
  );
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <NewImportCard />
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        caption={t('history')}
        columns={columns}
        data={list.data?.data ?? []}
        loading={list.isPending}
        loadingLabel={tc('loading')}
        emptyLabel={t('empty')}
        onRowClick={(j) => router.push(`/app/imports/${j.id}`)}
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
