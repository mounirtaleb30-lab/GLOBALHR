import { getTranslations } from 'next-intl/server';
import { PlatformDashboard } from '@/features/platform/dashboard';

export async function generateMetadata() {
  const t = await getTranslations('platform.nav');
  return { title: t('dashboard'), robots: { index: false, follow: false } };
}

export default function Page() {
  return <PlatformDashboard />;
}
