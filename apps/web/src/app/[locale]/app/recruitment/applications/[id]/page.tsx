import { getTranslations } from 'next-intl/server';
import { ApplicationPage } from '@/features/recruitment/application';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('recruitment') };
}

/** Intervenants sans rôle compris : l'API ne montre que les candidatures où l'on intervient */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission={[]} module="recruitment">
      <ApplicationPage id={id} />
    </RequirePermission>
  );
}
