'use client';

import { IMPORT_ROW_STATUSES, type ImportRowError, type ImportRowStatus } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Play, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { ACTIVE_STATUSES, importApi, importKeys, saveAs } from './api';
import { STATUS_TONE } from './imports-page';

const ROW_TONE = {
  PENDING: 'neutral',
  VALID: 'success',
  INVALID: 'destructive',
  APPLIED: 'success',
  FAILED: 'destructive',
  SKIPPED: 'neutral',
} as const;

/** Anomalie traduite : règle d'import, règle métier, code d'erreur, sinon message serveur */
function useRowError() {
  const t = useTranslations('imports.rowErrors');
  const te = useTranslations('errors');
  return (e: ImportRowError) =>
    t.has(e.code)
      ? t(e.code)
      : te.has(`orgRules.${e.code}`)
        ? te(`orgRules.${e.code}`)
        : te.has(`trainingRules.${e.code}`)
          ? te(`trainingRules.${e.code}`)
          : te.has(e.code)
            ? te(e.code)
            : e.message;
}

function Rows({ id, active, jobStatus }: { id: string; active: boolean; jobStatus: string }) {
  const t = useTranslations('imports');
  const tc = useTranslations('common');
  const describe = useRowError();
  const [status, setStatus] = useState<ImportRowStatus | ''>('');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const rows = useQuery({
    // L'état de l'import fait partie de la clé : à la fin du traitement (le suivi s'arrête),
    // les lignes sont relues une dernière fois et montrent leur statut final
    queryKey: [...importKeys.rows(id, status, cursor), jobStatus],
    queryFn: () => importApi.rows(id, status, cursor),
    refetchInterval: active ? 2000 : false,
  });
  return (
    <Card role="region" aria-label={t('rowsTitle')}>
      <CardHeader>
        <CardTitle>{t('rowsTitle')}</CardTitle>
        <Field id="row-status" label={t('rowFilter')}>
          <Select
            id="row-status"
            className="w-auto"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as ImportRowStatus | '');
              setCursors([]);
            }}
          >
            <option value="">{tc('all')}</option>
            {IMPORT_ROW_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`rowStatus.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </CardHeader>
      <CardContent>
        {rows.data?.data.length === 0 && <p className="text-sm">{t('noRows')}</p>}
        <ul className="divide-y">
          {rows.data?.data.map((r) => (
            <li key={r.rowNumber} className="space-y-1 py-2">
              <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                <span className="font-mono text-xs text-muted-foreground">
                  {t('rowNumber', { n: r.rowNumber })}
                </span>
                <span dir="auto">{r.label}</span>
                <Badge tone={ROW_TONE[r.status]}>{t(`rowStatus.${r.status}`)}</Badge>
                {r.entityId && r.status === 'APPLIED' && (
                  <span className="sr-only">{t('applied')}</span>
                )}
              </p>
              {r.errors.length > 0 && (
                <ul className="space-y-0.5 ps-4 text-xs text-destructive">
                  {r.errors.map((e, i) => (
                    <li key={i}>
                      {e.column && (
                        <code dir="ltr" className="me-1 font-mono">
                          {e.column}
                        </code>
                      )}
                      {describe(e)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {(cursors.length > 0 || rows.data?.page.nextCursor) && (
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={cursors.length === 0}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              {tc('previous')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!rows.data?.page.nextCursor}
              onClick={() =>
                rows.data?.page.nextCursor && setCursors([...cursors, rows.data.page.nextCursor])
              }
            >
              {tc('next')}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ImportDetailPage({ id }: { id: string }) {
  const t = useTranslations('imports');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const job = useQuery({
    queryKey: importKeys.job(id),
    queryFn: () => importApi.job(id),
    refetchInterval: (q) =>
      q.state.data && (ACTIVE_STATUSES as readonly string[]).includes(q.state.data.status)
        ? 1500
        : false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tenant', 'imports'] });
  const action = (fn: (id: string) => Promise<unknown>, done: string) =>
    fn(id)
      .then(() => {
        toast.success(done);
        void refresh();
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });
  const run = useMutation({
    mutationFn: () => action(importApi.run, t('started')),
  });
  if (job.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (job.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(job.error)}
      </p>
    );
  const j = job.data;
  const active = (ACTIVE_STATUSES as readonly string[]).includes(j.status);
  const c = j.counts;
  const stats: [string, number][] = [
    [t('rowStatus.VALID'), c.VALID],
    [t('rowStatus.INVALID'), c.INVALID],
    [t('rowStatus.APPLIED'), c.APPLIED],
    [t('rowStatus.FAILED'), c.FAILED],
    [t('rowStatus.SKIPPED'), c.SKIPPED],
  ];
  return (
    <div className="space-y-6">
      <Link
        href="/app/imports"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={`${t(`kinds.${j.kind}`)} — ${j.fileName}`}
        subtitle={t('createdBy', {
          name: j.createdBy ?? tc('none'),
          date: format.dateTime(j.createdAt),
        })}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() =>
                importApi
                  .report(id)
                  .then(({ blob, fileName }) => saveAs(blob, fileName))
                  .catch((e: unknown) => toast.error(errorMessage(e)))
              }
            >
              <Download aria-hidden />
              {t('report')}
            </Button>
            {j.status === 'SIMULATED' && c.VALID > 0 && (
              <Button disabled={run.isPending} onClick={() => run.mutate()}>
                <Play aria-hidden />
                {t('run', { count: c.VALID })}
              </Button>
            )}
            {j.status === 'COMPLETED_WITH_ERRORS' && (
              <Button
                variant="outline"
                onClick={() => void action(importApi.retry, t('retried')).catch(() => undefined)}
              >
                <RotateCcw aria-hidden />
                {t('retry', { count: c.FAILED })}
              </Button>
            )}
            {(active || j.status === 'SIMULATED') && (
              <ConfirmDialog
                title={t('cancelTitle')}
                description={t('cancelIntro')}
                confirmLabel={t('cancel')}
                destructive
                onConfirm={() => action(importApi.cancel, t('cancelled'))}
                trigger={(open) => (
                  <Button variant="outline" onClick={open}>
                    {t('cancel')}
                  </Button>
                )}
              />
            )}
          </>
        }
      />
      <Card role="region" aria-label={t('summary')}>
        <CardContent className="space-y-3 pt-6">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={STATUS_TONE[j.status]}>{t(`status.${j.status}`)}</Badge>
            {t(`statusHelp.${j.status}`)}
          </p>
          {j.error && (
            <p role="alert" className="text-sm text-destructive">
              {t('engineError')}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div>
              <dt className="text-xs uppercase tracking-wide">{t('totalRows')}</dt>
              <dd className="text-lg font-semibold text-foreground">{j.totalRows}</dd>
            </div>
            {stats.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs uppercase tracking-wide">{label}</dt>
                <dd className="text-lg font-semibold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          {j.status === 'SIMULATED' && <p className="text-xs">{t('runHelp')}</p>}
        </CardContent>
      </Card>
      <Rows id={id} active={active} jobStatus={j.status} />
    </div>
  );
}
