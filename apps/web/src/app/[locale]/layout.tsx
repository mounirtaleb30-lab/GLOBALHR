import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/noto-sans-arabic/index.css';
import { THEME_COOKIE, isRtl } from '@ghr/contracts';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { MotionProvider } from '@/components/effects';
import { QueryProvider } from '@/components/providers/query-provider';
import { Toaster } from '@/components/ui/toaster';
import { routing } from '@/i18n/routing';
import '../globals.css';

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'app' });
  return {
    title: { default: t('name'), template: `%s · ${t('name')}` },
    description: t('tagline'),
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  // Rendu à la requête : la CSP porte un nonce propre à chaque requête (src/proxy.ts), qu'une
  // page pré-générée ne pourrait pas connaître (ses scripts seraient bloqués)
  await connection();
  setRequestLocale(locale);
  const dir = isRtl(locale) ? 'rtl' : 'ltr';
  // Thème choisi (cookie posé par le sélecteur, aligné sur le compte) : appliqué au rendu
  // serveur, sans script ni flash ; « system » suit prefers-color-scheme (globals.css)
  const stored = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = stored === 'LIGHT' ? 'light' : stored === 'DARK' ? 'dark' : 'system';

  return (
    <html lang={locale} dir={dir} data-theme={theme} suppressHydrationWarning>
      <body className="min-h-screen">
        <NextIntlClientProvider>
          <QueryProvider>
            <MotionProvider>
              {children}
              <Toaster dir={dir} />
            </MotionProvider>
          </QueryProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
