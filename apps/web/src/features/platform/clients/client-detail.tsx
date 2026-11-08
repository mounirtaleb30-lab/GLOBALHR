'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { useCanWrite } from '../session';
import { ActiveBadge, ConfirmDialog, PageHeader, TenantStatusBadge, useFormatDate } from '../ui';
import { ClientFormDialog } from './client-form-dialog';

export function ClientDetail({ clientId }: { clientId: string }) {
  const t = useTranslations('clients');
  const tc = useTranslations('common');
  const te = useTranslations('enums');
  const tt = useTranslations('tenants');
  const canWrite = useCanWrite();
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const queryClient = useQueryClient();
  const client = useQuery({
    queryKey: platformKeys.client(clientId),
    queryFn: () => platformApi.client(clientId),
  });
  const tenantParams = { clientId, limit: 100 };
  const tenants = useQuery({
    queryKey: platformKeys.tenants(tenantParams),
    queryFn: () => platformApi.tenants(tenantParams),
  });

  const toggle = useMutation({
    mutationFn: (status: 'ACTIVE' | 'INACTIVE') => platformApi.updateClient(clientId, { status }),
    onSuccess: (c) => {
      toast.success(c.status === 'ACTIVE' ? t('activated') : t('deactivated'));
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (client.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(client.error)}
      </p>
    );
  if (!client.data) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  const c = client.data;

  return (
    <div className="space-y-6">
      <Link
        href="/platform/clients"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={c.name}
        subtitle={c.legalName}
        actions={
          canWrite && (
            <>
              <ClientFormDialog
                client={c}
                trigger={
                  <Button variant="outline">
                    <Pencil aria-hidden />
                    {tc('edit')}
                  </Button>
                }
              />
              {c.status === 'ACTIVE' ? (
                <ConfirmDialog
                  title={t('deactivate')}
                  description={c.name}
                  confirmLabel={t('deactivate')}
                  destructive
                  onConfirm={() => toggle.mutateAsync('INACTIVE')}
                  trigger={(open) => (
                    <Button variant="outline" onClick={open}>
                      {t('deactivate')}
                    </Button>
                  )}
                />
              ) : (
                <Button
                  variant="outline"
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate('ACTIVE')}
                >
                  {t('activate')}
                </Button>
              )}
            </>
          )
        }
      />
      <Card>
        <CardContent className="grid gap-4 pt-5 sm:grid-cols-4">
          <div>
            <p className="text-xs">{tc('status')}</p>
            <ActiveBadge active={c.status === 'ACTIVE'} label={te(`clientStatus.${c.status}`)} />
          </div>
          <div>
            <p className="text-xs">{t('country')}</p>
            <p className="text-foreground">{c.countryCode}</p>
          </div>
          <div>
            <p className="text-xs">{t('billingEmail')}</p>
            <p className="break-all text-foreground">{c.billingEmail ?? tc('none')}</p>
          </div>
          <div>
            <p className="text-xs">{tc('createdAt')}</p>
            <p className="text-foreground">{format.date(c.createdAt)}</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('tenantsOfClient')}</CardTitle>
          {canWrite && c.status === 'ACTIVE' && (
            <Link
              href={`/platform/tenants/new?clientId=${c.id}`}
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              <Plus aria-hidden className="size-4" />
              {t('newTenant')}
            </Link>
          )}
        </CardHeader>
        <CardContent>
          {tenants.data?.data.length === 0 && <p>{tt('empty')}</p>}
          <ul className="divide-y">
            {tenants.data?.data.map((tenant) => (
              <li key={tenant.id} className="flex items-center justify-between gap-3 py-2">
                <Link
                  href={`/platform/tenants/${tenant.id}`}
                  className="font-medium text-foreground hover:underline"
                >
                  {tenant.name}{' '}
                  <span dir="ltr" className="font-mono text-xs text-muted-foreground">
                    ({tenant.slug})
                  </span>
                </Link>
                <TenantStatusBadge status={tenant.status} />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
