import { getTranslations } from 'next-intl/server';
import { AccountPage } from '@/features/tenant/account/account-page';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('account') };
}

export default function Page() {
  return <AccountPage />;
}
