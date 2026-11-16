import { getTranslations, setRequestLocale } from 'next-intl/server';
import { CareersList } from '@/features/recruitment/careers';

export async function generateMetadata() {
  const t = await getTranslations('careers');
  return { title: t('metaTitle') };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; tenant: string }>;
}) {
  const { locale, tenant } = await params;
  setRequestLocale(locale);
  return <CareersList tenant={tenant} />;
}
