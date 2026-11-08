import { getTranslations } from 'next-intl/server';
import { SettingsPage } from '@/features/platform/settings-page';

export async function generateMetadata() {
  const t = await getTranslations('platform.nav');
  return { title: t('settings'), robots: { index: false, follow: false } };
}

export default function Page() {
  return <SettingsPage />;
}
