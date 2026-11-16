import { Globe } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { LocaleSwitcher } from './locale-switcher';

export async function AppHeader() {
  const t = await getTranslations('app');
  return (
    <header className="glass sticky top-0 z-10 border-b">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-gradient-brand text-primary-foreground shadow-[var(--shadow-glow)]">
            <Globe aria-hidden className="size-4" />
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-tight">{t('name')}</p>
            <p className="text-xs text-muted-foreground">{t('tagline')}</p>
          </div>
        </div>
        <LocaleSwitcher />
      </div>
    </header>
  );
}
