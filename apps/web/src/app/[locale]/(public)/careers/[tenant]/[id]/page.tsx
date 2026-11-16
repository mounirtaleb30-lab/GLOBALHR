import { getTranslations, setRequestLocale } from 'next-intl/server';
import { CareersOpening } from '@/features/recruitment/careers';

export async function generateMetadata() {
  const t = await getTranslations('careers');
  return { title: t('metaTitle') };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; tenant: string; id: string }>;
}) {
  const { locale, tenant, id } = await params;
  setRequestLocale(locale);
  return <CareersOpening tenant={tenant} id={id} />;
}
