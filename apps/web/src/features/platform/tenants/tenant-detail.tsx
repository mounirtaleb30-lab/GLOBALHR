'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { PageHeader, TenantStatusBadge } from '../ui';
import { TenantAdmins } from './tenant-admins';
import { TenantBranding } from './tenant-branding';
import { TenantLicenses } from './tenant-licenses';
import { TenantMailServer } from './tenant-mail-server';
import { TenantModules } from './tenant-modules';
import { TenantOverview } from './tenant-overview';

export function TenantDetail({ tenantId }: { tenantId: string }) {
  const t = useTranslations('tenants');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const tenant = useQuery({
    queryKey: platformKeys.tenant(tenantId),
    queryFn: () => platformApi.tenant(tenantId),
  });

  if (tenant.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(tenant.error)}
      </p>
    );
  if (!tenant.data) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  const data = tenant.data;

  return (
    <div className="space-y-6">
      <Link
        href="/platform/tenants"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={data.name}
        subtitle={data.clientName}
        actions={<TenantStatusBadge status={data.status} />}
      />
      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">{t('tabs.overview')}</TabsTrigger>
          <TabsTrigger value="licenses">{t('tabs.licenses')}</TabsTrigger>
          <TabsTrigger value="modules">{t('tabs.modules')}</TabsTrigger>
          <TabsTrigger value="admins">{t('tabs.admins')}</TabsTrigger>
          <TabsTrigger value="branding">{t('tabs.branding')}</TabsTrigger>
          <TabsTrigger value="mail">{t('tabs.mailServer')}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <TenantOverview tenant={data} />
        </TabsContent>
        <TabsContent value="licenses">
          <TenantLicenses tenant={data} />
        </TabsContent>
        <TabsContent value="modules">
          <TenantModules tenant={data} />
        </TabsContent>
        <TabsContent value="admins">
          <TenantAdmins tenant={data} />
        </TabsContent>
        <TabsContent value="branding">
          <TenantBranding tenantId={data.id} />
        </TabsContent>
        <TabsContent value="mail">
          <TenantMailServer tenantId={data.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
