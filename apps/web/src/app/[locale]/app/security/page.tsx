import { getTranslations } from 'next-intl/server';
import { SecurityPage } from '@/features/tenant/security/security-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('security') };
}

export default function Page() {
  return (
    <RequirePermission permission="iam.security-policy:read">
      <SecurityPage />
    </RequirePermission>
  );
}
