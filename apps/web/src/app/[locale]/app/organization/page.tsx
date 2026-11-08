import { getTranslations } from 'next-intl/server';
import { OrganizationPage } from '@/features/organization/organization-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('organization') };
}

export default function Page() {
  return (
    <RequirePermission permission="organization.structure:read">
      <OrganizationPage />
    </RequirePermission>
  );
}
