'use client';

import type { AuditIntegrity } from '@ghr/contracts';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useFormatDate } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi } from '../api';

function issueLabel(
  t: ReturnType<typeof useTranslations>,
  issue: AuditIntegrity['issues'][number],
) {
  switch (issue.type) {
    case 'ROW_TAMPERED':
      return t('issues.ROW_TAMPERED', { id: issue.rowId });
    case 'BLOCK_MISMATCH':
      return t('issues.BLOCK_MISMATCH', {
        seq: issue.seq,
        expected: issue.expectedRows,
        actual: issue.actualRows,
      });
    case 'SEAL_INVALID':
      return t('issues.SEAL_INVALID', { seq: issue.seq });
    case 'CHAIN_BROKEN':
      return t('issues.CHAIN_BROKEN', { seq: issue.seq });
  }
}

/** Vérification à la demande de l'intégrité du journal (sceaux chaînés, empreintes) */
export function AuditIntegrityCard() {
  const t = useTranslations('auditIntegrity');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const verify = useMutation({ mutationFn: iamApi.verifyAudit });
  const report = verify.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {report?.status === 'BROKEN' ? (
            <ShieldAlert aria-hidden className="size-4 text-destructive" />
          ) : (
            <ShieldCheck aria-hidden className="size-4 text-primary" />
          )}
          {t('title')}
        </CardTitle>
        <Button
          variant="outline"
          size="sm"
          disabled={verify.isPending}
          onClick={() => verify.mutate()}
        >
          {verify.isPending ? t('running') : t('verify')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {!report && !verify.error && <p>{t('intro')}</p>}
        {verify.error && (
          <p role="alert" className="text-destructive">
            {errorMessage(verify.error)}
          </p>
        )}
        {report && (
          <>
            <p className="flex flex-wrap items-center gap-2 text-foreground">
              <Badge tone={report.status === 'VERIFIED' ? 'success' : 'destructive'}>
                {t(`status.${report.status}`)}
              </Badge>
              {report.sealedThrough
                ? t('sealedThrough', {
                    date: format.dateTime(report.sealedThrough),
                    seals: report.seals,
                    rows: report.sealedRows,
                  })
                : t('noSeal')}
            </p>
            <p className="text-xs">
              {t('pending', { count: report.pendingRows })}
              {report.legacyRows > 0 && ` ${t('legacy', { count: report.legacyRows })}`}
            </p>
            {report.issues.length > 0 && (
              <ul role="alert" className="list-disc space-y-1 ps-5 text-destructive">
                {report.issues.map((issue, i) => (
                  <li key={i} dir="auto">
                    {issueLabel(t, issue)}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
