import { getTranslations } from 'next-intl/server';
import { RecruitmentPage } from '@/features/recruitment/recruitment-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('recruitment') };
}

/** Accessible à tout utilisateur (onglet « Mes entretiens ») ; l'API contrôle chaque accès */
export default function Page() {
  return (
    <RequirePermission permission={[]} module="recruitment">
      <RecruitmentPage />
    </RequirePermission>
  );
}
