import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { ProvisionForm } from '@/features/platform/tenants/provision-form';

export async function generateMetadata() {
  const t = await getTranslations('tenants');
  return { title: t('provisionTitle'), robots: { index: false, follow: false } };
}

export default function Page() {
  return (
    <Suspense>
      <ProvisionForm />
    </Suspense>
  );
}
