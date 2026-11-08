import { getTranslations } from 'next-intl/server';
import { CompaniesPage } from '@/features/tenant/companies/companies-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('companies') };
}

export default function Page() {
  return (
    <RequirePermission permission="organization.company:read">
      <CompaniesPage />
    </RequirePermission>
  );
}
