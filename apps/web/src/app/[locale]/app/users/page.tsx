import { getTranslations } from 'next-intl/server';
import { UsersPage } from '@/features/tenant/users/users-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('users') };
}

export default function Page() {
  return (
    <RequirePermission permission="iam.user:read">
      <UsersPage />
    </RequirePermission>
  );
}
