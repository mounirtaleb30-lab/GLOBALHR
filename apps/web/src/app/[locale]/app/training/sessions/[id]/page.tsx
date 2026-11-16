import { getTranslations } from 'next-intl/server';
import { SessionDetailPage } from '@/features/training/session-detail';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('training') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="training.session:manage" module="training">
      <SessionDetailPage id={id} />
    </RequirePermission>
  );
}
