import { getTranslations } from 'next-intl/server';
import { TalentProfilePage } from '@/features/talent/profile-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('talent') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission={[]} module="talent">
      <TalentProfilePage employeeId={id} />
    </RequirePermission>
  );
}
