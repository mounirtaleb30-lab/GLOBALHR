import { getTranslations } from 'next-intl/server';
import { TenantHome } from '@/features/tenant/home';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('home') };
}

export default function Page() {
  return <TenantHome />;
}
