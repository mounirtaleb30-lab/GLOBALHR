import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthFrame } from '@/components/layout/auth-frame';
import { ActivationFlow } from '@/features/tenant/activation/activation-flow';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'activation' });
  return { title: t('title'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function ActivationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AuthFrame>
      <ActivationFlow />
    </AuthFrame>
  );
}
