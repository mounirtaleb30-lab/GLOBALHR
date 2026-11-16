import { getTranslations } from 'next-intl/server';
import { TimePage } from '@/features/time/time-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('time') };
}

export default function Page() {
  return (
    <RequirePermission permission={[]} module="time">
      <TimePage />
    </RequirePermission>
  );
}
