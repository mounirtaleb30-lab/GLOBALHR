import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthFrame } from '@/components/layout/auth-frame';
import { TenantLoginFlow } from '@/features/tenant/login/tenant-login-flow';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'tenantLogin' });
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default async function LoginPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AuthFrame>
      <TenantLoginFlow />
    </AuthFrame>
  );
}
