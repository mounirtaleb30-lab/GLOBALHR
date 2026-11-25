import { getTranslations } from 'next-intl/server';
import { AttestationsPage } from '@/features/attestations/attestations-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('attestations') };
}

export default function Page() {
  return (
    <RequirePermission permission={[]}>
      <AttestationsPage />
    </RequirePermission>
  );
}
