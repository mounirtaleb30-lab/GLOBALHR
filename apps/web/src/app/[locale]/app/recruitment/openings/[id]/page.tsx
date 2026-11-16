import { getTranslations } from 'next-intl/server';
import { OpeningPage } from '@/features/recruitment/openings';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('recruitment') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission
      permission={['recruitment.process:manage', 'recruitment.requisition:create']}
      module="recruitment"
    >
      <OpeningPage id={id} />
    </RequirePermission>
  );
}
