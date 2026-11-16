'use client';

import { useTranslations } from 'next-intl';
import { BrandingEditor } from '@/features/shared/branding-editor';
import { PageHeader } from '@/features/shared/ui';
import { brandingApi, tenantKeys } from './api';

/** Identité visuelle de l'espace (ADR-061) : appliquée aussitôt à toute l'interface */
export function TenantBrandingPage() {
  const t = useTranslations('branding');
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <BrandingEditor
        access={{
          queryKey: tenantKeys.branding,
          get: brandingApi.get,
          setColor: brandingApi.setColor,
          setLogo: brandingApi.setLogo,
          removeLogo: brandingApi.removeLogo,
          logoUrl: brandingApi.logoUrl,
        }}
      />
    </div>
  );
}
