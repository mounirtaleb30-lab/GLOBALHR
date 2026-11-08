import { getTranslations } from 'next-intl/server';
import { CompanyDetailPage } from '@/features/organization/company-detail';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('companies') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="organization.company:read">
      <CompanyDetailPage id={id} />
    </RequirePermission>
  );
}
