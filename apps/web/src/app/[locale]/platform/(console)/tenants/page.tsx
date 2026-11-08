import { getTranslations } from 'next-intl/server';
import { TenantsPage } from '@/features/platform/tenants/tenants-page';

export async function generateMetadata() {
  const t = await getTranslations('platform.nav');
  return { title: t('tenants'), robots: { index: false, follow: false } };
}

export default function Page() {
  return <TenantsPage />;
}
