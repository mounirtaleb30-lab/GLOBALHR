import { getTranslations } from 'next-intl/server';
import { AnalyticsPage } from '@/features/analytics/analytics-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('analytics') };
}

export default function Page() {
  return (
    <RequirePermission permission="analytics.dashboard:read">
      <AnalyticsPage />
    </RequirePermission>
  );
}
