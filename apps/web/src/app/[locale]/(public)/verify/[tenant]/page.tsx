import { getTranslations, setRequestLocale } from 'next-intl/server';
import { VerifyAttestation } from '@/features/attestations/verify';

export async function generateMetadata() {
  const t = await getTranslations('attestations.verify');
  return { title: t('metaTitle') };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; tenant: string }>;
}) {
  const { locale, tenant } = await params;
  setRequestLocale(locale);
  return <VerifyAttestation tenant={tenant} />;
}
