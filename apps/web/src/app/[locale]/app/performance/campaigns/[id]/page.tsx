import { getTranslations } from 'next-intl/server';
import { CampaignPage } from '@/features/performance/campaigns';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('performance') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="performance.campaign:manage" module="performance">
      <CampaignPage id={id} />
    </RequirePermission>
  );
}
