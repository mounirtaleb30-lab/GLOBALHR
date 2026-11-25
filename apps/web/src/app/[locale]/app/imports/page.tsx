import { getTranslations } from 'next-intl/server';
import { ImportsPage } from '@/features/imports/imports-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('imports') };
}

export default function Page() {
  return (
    <RequirePermission permission={['employee.import:manage', 'training.import:manage']}>
      <ImportsPage />
    </RequirePermission>
  );
}
