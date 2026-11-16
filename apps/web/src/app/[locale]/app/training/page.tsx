import { getTranslations } from 'next-intl/server';
import { RequirePermission } from '@/features/tenant/shell';
import { TrainingPage } from '@/features/training/training-page';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('training') };
}

export default function Page() {
  return (
    <RequirePermission
      permission={[
        'training.catalog:read',
        'training.request:create',
        'training.session:manage',
        'training.catalog:manage',
      ]}
      module="training"
    >
      <TrainingPage />
    </RequirePermission>
  );
}
