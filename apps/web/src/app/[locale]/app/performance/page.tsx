import { getTranslations } from 'next-intl/server';
import { PerformancePage } from '@/features/performance/performance-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('performance') };
}

export default function Page() {
  return (
    <RequirePermission permission={[]} module="performance">
      <PerformancePage />
    </RequirePermission>
  );
}
