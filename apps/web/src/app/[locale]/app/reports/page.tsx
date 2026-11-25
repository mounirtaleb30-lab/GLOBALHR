import { getTranslations } from 'next-intl/server';
import { ReportsPage } from '@/features/reports/reports-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('reports') };
}

export default function Page() {
  return (
    <RequirePermission permission={['report.shared:read', 'report.definition:manage']}>
      <ReportsPage />
    </RequirePermission>
  );
}
