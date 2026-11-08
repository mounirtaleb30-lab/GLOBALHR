import { getTranslations } from 'next-intl/server';
import { RolesPage } from '@/features/tenant/roles/roles-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('roles') };
}

export default function Page() {
  return (
    <RequirePermission permission="iam.role:read">
      <RolesPage />
    </RequirePermission>
  );
}
