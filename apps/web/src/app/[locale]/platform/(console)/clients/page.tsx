import { getTranslations } from 'next-intl/server';
import { ClientsPage } from '@/features/platform/clients/clients-page';

export async function generateMetadata() {
  const t = await getTranslations('platform.nav');
  return { title: t('clients'), robots: { index: false, follow: false } };
}

export default function Page() {
  return <ClientsPage />;
}
