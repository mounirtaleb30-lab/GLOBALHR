'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Mail, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useFormatDate } from '@/features/shared/ui';
import { platformKeys, tenantMailServerApi } from '../api';

/**
 * Serveur d'envoi d'un client, vu par le SuperAdmin (ADR-084) : état seulement. Le réglage
 * appartient au client (son mot de passe est chiffré par sa clé de données).
 */
export function TenantMailServer({ tenantId }: { tenantId: string }) {
  const t = useTranslations('tenants.mailServer');
  const tf = useTranslations('notifications.admin.server.failures');
  const { dateTime } = useFormatDate();
  const server = useQuery({
    queryKey: platformKeys.tenantMailServer(tenantId),
    queryFn: tenantMailServerApi(tenantId).get,
  });
  const data = server.data;
  if (!data) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{t('title')}</CardTitle>
          <Badge tone={data.enabled ? 'success' : 'neutral'}>
            {data.enabled ? t('own') : t('installation')}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!data.configured ? (
          <p className="flex items-center gap-2">
            <Mail aria-hidden className="size-4 text-muted-foreground" />
            {t('notConfigured')}
          </p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">{t('host')}</dt>
            <dd className="font-mono">{data.host}</dd>
            <dt className="text-muted-foreground">{t('fromAddress')}</dt>
            <dd>{data.fromAddress}</dd>
            <dt className="text-muted-foreground">{t('lastTest')}</dt>
            <dd className="flex items-start gap-2">
              {!data.lastTest ? (
                t('notTested')
              ) : data.lastTest.ok ? (
                <>
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                  {t('testOk', { at: dateTime(data.lastTest.at) })}
                </>
              ) : (
                <>
                  <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                  <span>
                    {t('testFailed', { at: dateTime(data.lastTest.at) })}{' '}
                    {tf(data.lastTest.failure ?? 'UNKNOWN')}
                  </span>
                </>
              )}
            </dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
