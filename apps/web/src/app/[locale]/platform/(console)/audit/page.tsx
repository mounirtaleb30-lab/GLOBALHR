import { getTranslations } from 'next-intl/server';
import { AuditPage } from '@/features/platform/audit-page';

export async function generateMetadata() {
  const t = await getTranslations('platform.nav');
  return { title: t('audit'), robots: { index: false, follow: false } };
}

export default function Page() {
  return <AuditPage />;
}
