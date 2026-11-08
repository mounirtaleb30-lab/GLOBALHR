import { Globe } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';
import { LocaleSwitcher } from './locale-switcher';

/** Cadre des pages d'authentification (connexion, activation) */
export async function AuthFrame({ children }: { children: ReactNode }) {
  const t = await getTranslations('app');
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-8">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Globe aria-hidden className="size-4" />
          </span>
          <span className="text-sm font-semibold">{t('name')}</span>
        </div>
        <LocaleSwitcher />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <Suspense>{children}</Suspense>
      </main>
    </div>
  );
}
