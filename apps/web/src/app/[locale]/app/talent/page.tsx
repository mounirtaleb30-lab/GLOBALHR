import { getTranslations } from 'next-intl/server';
import { TalentPage } from '@/features/talent/talent-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('talent') };
}

export default function Page() {
  return (
    <RequirePermission permission={[]} module="talent">
      <TalentPage />
    </RequirePermission>
  );
}
