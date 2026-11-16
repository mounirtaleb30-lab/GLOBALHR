import { getTranslations } from 'next-intl/server';
import { TenantBrandingPage } from '@/features/tenant/branding-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('branding') };
}

export default function Page() {
  return (
    <RequirePermission permission="tenant.branding:manage">
      <TenantBrandingPage />
    </RequirePermission>
  );
}
