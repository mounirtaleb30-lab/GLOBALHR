import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthFrame } from '@/components/layout/auth-frame';
import { LoginFlow } from '@/features/platform/login/login-flow';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'login' });
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default async function PlatformLoginPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AuthFrame>
      <LoginFlow />
    </AuthFrame>
  );
}
